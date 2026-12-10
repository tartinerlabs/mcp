import { describe, expect, it, vi } from "vitest";
import {
  BING_API,
  createBingClient,
  createBingOAuthClient,
  toIsoDate,
} from "../src/bing/client.ts";
import {
  BingApiError,
  CredentialsError,
  classifyError,
  NetworkError,
  UnexpectedResponseError,
} from "../src/utils/errors.ts";

function stubFetch(response: Response) {
  return vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
}

describe("createBingClient", () => {
  it("should refuse to start without an API key", () => {
    expect(() => createBingClient("")).toThrow(CredentialsError);
  });

  it("should send the key as the apikey parameter and no authorization header", async () => {
    const fetch = stubFetch(Response.json({ d: [{ Url: "https://a.com/" }] }));
    const client = createBingClient("key-123", fetch);
    expect(await client.getUserSites()).toEqual([{ Url: "https://a.com/" }]);

    const url = fetch.mock.calls[0]?.[0] as URL;
    const init = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(url.href).toBe(`${BING_API}/GetUserSites?apikey=key-123`);
    expect(init.headers).toEqual({ accept: "application/json" });
  });

  it("should send an OAuth token as a bearer header and no apikey parameter", async () => {
    const fetch = stubFetch(Response.json({ d: [] }));
    await createBingOAuthClient("token-123", fetch).getUserSites();

    const url = fetch.mock.calls[0]?.[0] as URL;
    const init = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(url.href).toBe(`${BING_API}/GetUserSites`);
    expect(init.headers).toEqual({
      accept: "application/json",
      authorization: "Bearer token-123",
    });
  });

  it("should pass siteUrl and url as query parameters", async () => {
    const fetch = stubFetch(Response.json({ d: { Url: "x" } }));
    await createBingClient("test-key", fetch).getUrlInfo(
      "https://a.com/",
      "https://a.com/p?q=1",
    );
    const url = fetch.mock.calls[0]?.[0] as URL;
    expect(url.pathname.endsWith("/GetUrlInfo")).toBe(true);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      siteUrl: "https://a.com/",
      url: "https://a.com/p?q=1",
      apikey: "test-key",
    });
  });

  it.each([
    ["getCrawlStats", "GetCrawlStats"],
    ["getCrawlIssues", "GetCrawlIssues"],
    ["getFeeds", "GetFeeds"],
    ["getQueryStats", "GetQueryStats"],
    ["getPageStats", "GetPageStats"],
  ] as const)(
    "should call %s as %s and treat a null result as empty",
    async (name, method) => {
      const fetch = stubFetch(Response.json({ d: null }));
      expect(
        await createBingClient("test-key", fetch)[name]("https://a.com/"),
      ).toEqual([]);
      expect(String(fetch.mock.calls[0]?.[0])).toBe(
        `${BING_API}/${method}?siteUrl=https%3A%2F%2Fa.com%2F&apikey=test-key`,
      );
    },
  );

  it("should throw BingApiError with the fault body", async () => {
    const body = { ErrorCode: 14, Message: "Not authorized" };
    const error = await createBingClient(
      "test-key",
      stubFetch(Response.json(body, { status: 403 })),
    )
      .getUserSites()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BingApiError);
    expect(error).toMatchObject({ status: 403, data: body });
  });

  it("should treat a fault delivered with HTTP 200 as an error", async () => {
    const error = await createBingClient(
      "test-key",
      stubFetch(Response.json({ ErrorCode: 3, Message: "Invalid" })),
    )
      .getUserSites()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BingApiError);
  });

  it("should reject a success body that is not JSON", async () => {
    const error = await createBingClient(
      "test-key",
      stubFetch(new Response("<html>")),
    )
      .getUserSites()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnexpectedResponseError);
  });

  it("should wrap a fetch failure as NetworkError", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValue(new TypeError("Network connection lost."));
    const error = await createBingClient("test-key", fetch)
      .getUserSites()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NetworkError);
  });

  it("should keep the key out of every error", async () => {
    const key = "secret-key-123";
    const fault = await createBingClient(
      key,
      stubFetch(
        Response.json(
          { ErrorCode: 8, Message: `Bad parameter apikey=${key}` },
          { status: 400 },
        ),
      ),
    )
      .getUserSites()
      .catch((e: unknown) => e);
    const network = await createBingClient(
      key,
      vi.fn<typeof globalThis.fetch>().mockRejectedValue(
        new TypeError(
          `fetch failed for ${BING_API}/GetUserSites?apikey=${key}`,
          {
            cause: Object.assign(new Error(`connect ${key}`), {
              code: "ECONNRESET",
            }),
          },
        ),
      ),
    )
      .getUserSites()
      .catch((e: unknown) => e);

    for (const error of [fault, network]) {
      const seen = [
        (error as Error).message,
        JSON.stringify((error as BingApiError).data ?? null),
        String(((error as Error).cause as Error | undefined)?.message),
        classifyError(error).message,
      ].join(" ");
      expect(seen).not.toContain(key);
    }
    expect(classifyError(fault).message).toContain("apikey=[hidden]");
    expect(classifyError(network).message).toContain("ECONNRESET");
  });
});

describe("toIsoDate", () => {
  it("should convert WCF dates, with or without an offset", () => {
    expect(toIsoDate("/Date(1768435200000)/")).toBe("2026-01-15T00:00:00.000Z");
    expect(toIsoDate("/Date(1768435200000-0700)/")).toBe(
      "2026-01-15T00:00:00.000Z",
    );
    expect(toIsoDate("/Date(-86400000)/")).toBe("1969-12-31T00:00:00.000Z");
  });

  it("should map Bing's unset date (1601-01-01) to null", () => {
    expect(toIsoDate("/Date(-11644473600000)/")).toBeNull();
    expect(toIsoDate("/Date(-11644473600000-0800)/")).toBeNull();
  });

  it("should pass other strings through and map missing values to null", () => {
    expect(toIsoDate("2026-01-15")).toBe("2026-01-15");
    expect(toIsoDate(undefined)).toBeNull();
  });
});
