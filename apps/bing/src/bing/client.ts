import {
  BingApiError,
  CredentialsError,
  NetworkError,
  UnexpectedResponseError,
} from "../utils/errors.ts";

/** The WCF JSON endpoint. */
export const BING_API = "https://ssl.bing.com/webmaster/api.svc/json";
const TIMEOUT_MS = 30_000;

/** Bing's WCF JSON encodes dates as `/Date(1700000000000)/`, optionally with a `+0000` offset. */
export type BingDate = string;

export interface BingSite {
  Url?: string;
  IsVerified?: boolean;
  AuthenticationCode?: string;
  DnsVerificationCode?: string;
}

export interface BingUrlInfo {
  Url?: string;
  AnchorCount?: number;
  DiscoveryDate?: BingDate;
  DocumentSize?: number;
  HttpStatus?: number;
  IsPage?: boolean;
  LastCrawledDate?: BingDate;
  TotalChildUrlCount?: number;
}

export interface BingCrawlStats {
  Date?: BingDate;
  AllOtherCodes?: number;
  BlockedByRobotsTxt?: number;
  Code2xx?: number;
  Code301?: number;
  Code302?: number;
  Code4xx?: number;
  Code5xx?: number;
  ConnectionTimeout?: number;
  ContainsMalware?: number;
  CrawledPages?: number;
  CrawlErrors?: number;
  DnsFailures?: number;
  InIndex?: number;
  InLinks?: number;
}

export interface BingCrawlIssue {
  Url?: string;
  HttpCode?: number;
  InLinks?: number;
  /** A bit-flag set of CrawlIssues values. */
  Issues?: number;
}

export interface BingFeed {
  Url?: string;
  Type?: string;
  Status?: string;
  Compressed?: boolean;
  FileSize?: number;
  LastCrawled?: BingDate;
  Submitted?: BingDate;
  UrlCount?: number;
}

/** One row of GetQueryStats; GetPageStats rows have the same shape with the page URL in `Query`. */
export interface BingTrafficStats {
  Query?: string;
  Date?: BingDate;
  Impressions?: number;
  Clicks?: number;
  AvgImpressionPosition?: number;
  AvgClickPosition?: number;
}

/** The Bing Webmaster operations the commands depend on. */
export interface BingClient {
  getUserSites(): Promise<BingSite[]>;
  getUrlInfo(siteUrl: string, url: string): Promise<BingUrlInfo>;
  getCrawlStats(siteUrl: string): Promise<BingCrawlStats[]>;
  getCrawlIssues(siteUrl: string): Promise<BingCrawlIssue[]>;
  getFeeds(siteUrl: string): Promise<BingFeed[]>;
  getQueryStats(siteUrl: string): Promise<BingTrafficStats[]>;
  getPageStats(siteUrl: string): Promise<BingTrafficStats[]>;
}

/**
 * Resolves the client lazily, inside each command, so `--help` works without
 * an API key and a missing key is reported like any other error.
 */
export type BingClientProvider = () => BingClient | Promise<BingClient>;

/** Bing sends 1601-01-01 (the Windows FILETIME epoch) for a date it has not set. */
const UNSET_DATE_MS = Date.UTC(1601, 0, 1);

/** `/Date(ms)/` (or `/Date(ms+0000)/`) as an ISO 8601 string; anything else is passed through, `undefined` and Bing's unset date become null. */
export function toIsoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(value);
  if (!match?.[1]) return value;
  const date = new Date(Number(match[1]));
  if (date.getTime() <= UNSET_DATE_MS) return null;
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

/** Replaces every occurrence of the key in text that Bing sent back. */
function hideKey(data: unknown, apiKey: string): unknown {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return data;
  }
  return Object.fromEntries(
    Object.entries(data).map(([name, value]) => [
      name,
      typeof value === "string" ? value.replaceAll(apiKey, "[hidden]") : value,
    ]),
  );
}

/**
 * A client for the account that owns the API key. Bing only accepts the key
 * as the `apikey` query parameter, so request URLs are secret: they are never
 * put into an error, and the key is blanked in anything Bing echoes back.
 */
export function createBingClient(
  apiKey = process.env.BING_API_KEY,
  fetchImpl?: typeof fetch,
): BingClient {
  if (!apiKey) {
    throw new CredentialsError(
      "BING_API_KEY is not set. Generate a key in Bing Webmaster Tools (Settings, API Access).",
    );
  }
  return buildClient({ apiKey }, fetchImpl);
}

/** A client that sends an OAuth access token as a bearer header, never as an `apikey` query parameter. */
export function createBingOAuthClient(
  accessToken: string,
  fetchImpl?: typeof fetch,
): BingClient {
  return buildClient({ accessToken }, fetchImpl);
}

function buildClient(
  credential: { apiKey: string } | { accessToken: string },
  fetchImpl?: typeof fetch,
): BingClient {
  const key =
    "apiKey" in credential ? credential.apiKey : credential.accessToken;
  const send = fetchImpl ?? fetch;

  async function call<T>(
    method: string,
    query: Record<string, string> = {},
  ): Promise<T> {
    const url = new URL(`${BING_API}/${method}`);
    for (const [name, value] of Object.entries(query)) {
      url.searchParams.set(name, value);
    }
    const headers: Record<string, string> = { accept: "application/json" };
    if ("apiKey" in credential) url.searchParams.set("apikey", key);
    else headers.authorization = `Bearer ${key}`;
    const response = await send(url, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((error: unknown) => {
      // Keep only the error code: a fetch error's message can hold the URL.
      if (error instanceof TypeError) {
        const code = (error.cause as { code?: unknown } | undefined)?.code;
        throw new NetworkError("fetch failed", { cause: { code } });
      }
      throw error;
    });
    const data = hideKey(await response.json().catch(() => undefined), key);
    if (!response.ok) throw new BingApiError(response.status, data);
    // Success is `{"d": ...}`; a fault can also arrive with HTTP 200.
    if (typeof data !== "object" || data === null || !("d" in data)) {
      if (typeof data === "object" && data !== null && "ErrorCode" in data) {
        throw new BingApiError(response.status, data);
      }
      throw new UnexpectedResponseError(
        "Bing returned a response without the expected data.",
      );
    }
    return data.d as T;
  }

  const list = async <T>(method: string, siteUrl: string) =>
    (await call<T[] | null>(method, { siteUrl })) ?? [];

  return {
    getUserSites: async () =>
      (await call<BingSite[] | null>("GetUserSites")) ?? [],
    getUrlInfo: (siteUrl, url) =>
      call<BingUrlInfo>("GetUrlInfo", { siteUrl, url }),
    getCrawlStats: (siteUrl) => list<BingCrawlStats>("GetCrawlStats", siteUrl),
    getCrawlIssues: (siteUrl) =>
      list<BingCrawlIssue>("GetCrawlIssues", siteUrl),
    getFeeds: (siteUrl) => list<BingFeed>("GetFeeds", siteUrl),
    getQueryStats: (siteUrl) =>
      list<BingTrafficStats>("GetQueryStats", siteUrl),
    getPageStats: (siteUrl) => list<BingTrafficStats>("GetPageStats", siteUrl),
  };
}
