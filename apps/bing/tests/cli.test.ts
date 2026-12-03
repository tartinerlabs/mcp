import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../package.json" with { type: "json" };
import type { BingClient, BingClientProvider } from "../src/bing/client.ts";
import { createProgram } from "../src/cli.ts";
import { BingApiError, CredentialsError } from "../src/utils/errors.ts";

const SITE = "https://example.com/";
// 2026-01-15T00:00:00.000Z
const DATE = "/Date(1768435200000)/";
const ISO = "2026-01-15T00:00:00.000Z";

/** A client whose methods resolve to empty results unless overridden; every method is a spy. */
function mockClient(overrides: Partial<BingClient> = {}): BingClient {
  const client: BingClient = {
    getUserSites: vi.fn(async () => []),
    getUrlInfo: vi.fn(async () => ({})),
    getCrawlStats: vi.fn(async () => []),
    getCrawlIssues: vi.fn(async () => []),
    getFeeds: vi.fn(async () => []),
    getQueryStats: vi.fn(async () => []),
    getPageStats: vi.fn(async () => []),
  };
  for (const [name, impl] of Object.entries(overrides)) {
    (client as unknown as Record<string, unknown>)[name] = vi.fn(
      impl as (...args: never[]) => unknown,
    );
  }
  return client;
}

/** Runs the CLI against a client provider, capturing stdout, stderr and the exit code. */
async function runWith(args: string[], getClient: BingClientProvider) {
  let stderr = "";
  let stdout = "";
  const program = createProgram(getClient);
  for (const command of [program, ...program.commands]) {
    command.exitOverride().configureOutput({
      writeOut: (text) => {
        stdout += text;
      },
      writeErr: (text) => {
        stderr += text;
      },
    });
  }
  const exitCode = await program
    .parseAsync(args, { from: "user" })
    .then(() => process.exitCode ?? 0)
    .catch((error: { exitCode?: number }) => error.exitCode ?? 1);
  stdout += vi
    .mocked(console.log)
    .mock.calls.map(([text]) => text)
    .join("\n");
  return { exitCode, stdout, stderr };
}

/** Runs the CLI with a mocked client and parses its JSON output. */
async function run(args: string[], client: BingClient = mockClient()) {
  const result = await runWith(args, () => client);
  return {
    ...result,
    body: result.stdout ? JSON.parse(result.stdout) : undefined,
  };
}

/** A provider for a machine with no BING_API_KEY. */
const noKey: BingClientProvider = () => {
  throw new CredentialsError("BING_API_KEY is not set.");
};

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe("program", () => {
  it("should print its version", async () => {
    const result = await runWith(["--version"], noKey);
    expect(result).toMatchObject({ exitCode: 0, stdout: `${pkg.version}\n` });
  });

  it("should offer exactly the six commands", () => {
    const names = createProgram(noKey).commands.map((command) =>
      command.name(),
    );
    expect(names.sort()).toEqual([
      "crawl-issues",
      "crawl-stats",
      "performance",
      "sitemaps",
      "sites",
      "url-info",
    ]);
  });

  it("should show help without an API key", async () => {
    const result = await runWith(["--help"], noKey);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("BING_API_KEY");
  });

  it("should report a missing API key as an auth error", async () => {
    const result = await runWith(["sites"], noKey);
    expect(result).toMatchObject({
      exitCode: 1,
      stdout: "",
      stderr: expect.stringContaining("[auth] BING_API_KEY is not set."),
    });
  });
});

describe("input validation", () => {
  it.each([
    [["url-info", "example.com", "https://example.com/"], "http"],
    [["url-info", SITE, "/page"], "absolute http(s) URL"],
    [["crawl-stats", "example.com"], "siteUrl"],
    [["crawl-issues", SITE, "--limit", "501"], "limit"],
    [["crawl-issues", SITE, "--limit", "many"], "limit"],
    [["performance", SITE, "--dimension", "country"], "dimension"],
    [["performance", SITE, "--start-date", "yesterday"], "YYYY-MM-DD"],
  ])("should reject bad input for %j", async (args, expected) => {
    const client = mockClient();
    const result = await run(args, client);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[invalid_input]");
    expect(result.stderr).toContain(expected);
    for (const method of Object.values(client)) {
      expect(method).not.toHaveBeenCalled();
    }
  });

  it("should require the site URL argument", async () => {
    const result = await run(["sitemaps"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("site-url");
  });
});

describe("sites", () => {
  it("should shape sites", async () => {
    const client = mockClient({
      getUserSites: async () => [{ Url: SITE, IsVerified: true }],
    });
    const result = await run(["sites"], client);
    expect(result.exitCode).toBe(0);
    expect(result.body).toEqual({
      sites: [{ siteUrl: SITE, isVerified: true }],
    });
  });

  it("should add a note when there are none", async () => {
    const result = await run(["sites"]);
    expect(result.body.note).toContain("No sites");
  });
});

describe("url-info", () => {
  it("should convert WCF dates to ISO strings", async () => {
    const client = mockClient({
      getUrlInfo: async () => ({
        Url: `${SITE}a`,
        HttpStatus: 200,
        IsPage: true,
        DiscoveryDate: DATE,
        LastCrawledDate: DATE,
        DocumentSize: 1234,
        AnchorCount: 3,
      }),
    });
    const result = await run(["url-info", SITE, `${SITE}a`], client);
    expect(client.getUrlInfo).toHaveBeenCalledWith(SITE, `${SITE}a`);
    expect(result.body).toMatchObject({
      httpStatus: 200,
      discoveredAt: ISO,
      lastCrawledAt: ISO,
      documentSize: 1234,
    });
  });

  it("should note a URL that was never crawled", async () => {
    const result = await run(["url-info", SITE, `${SITE}new`]);
    const body = result.body;
    expect(body.lastCrawledAt).toBeNull();
    expect(body.note).toContain("not indexed");
  });

  it("should classify a Bing fault", async () => {
    const client = mockClient({
      getUrlInfo: async () => {
        throw new BingApiError(400, { ErrorCode: 7, Message: "Invalid URL" });
      },
    });
    const result = await run(["url-info", SITE, `${SITE}a`], client);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[invalid_input]");
  });
});

describe("crawl-stats", () => {
  it("should shape daily rows", async () => {
    const client = mockClient({
      getCrawlStats: async () => [
        { Date: DATE, CrawledPages: 10, Code4xx: 2, InIndex: 8 },
      ],
    });
    const result = await run(["crawl-stats", SITE], client);
    expect(result.body.stats[0]).toMatchObject({
      date: ISO,
      crawledPages: 10,
      code4xx: 2,
      inIndex: 8,
    });
  });
});

describe("crawl-issues", () => {
  it("should sort by inbound links and apply the limit", async () => {
    const client = mockClient({
      getCrawlIssues: async () => [
        { Url: "a", HttpCode: 404, InLinks: 1, Issues: 2 },
        { Url: "b", HttpCode: 500, InLinks: 9, Issues: 4 },
      ],
    });
    const result = await run(["crawl-issues", SITE, "--limit", "1"], client);
    const body = result.body;
    expect(body.total).toBe(2);
    expect(body.issues).toEqual([
      { url: "b", httpCode: 500, inLinks: 9, issues: 4 },
    ]);
  });

  it("should report a zero HTTP status as null", async () => {
    const client = mockClient({
      getUrlInfo: async () => ({ Url: `${SITE}a`, HttpStatus: 0 }),
    });
    const result = await run(["url-info", SITE, `${SITE}a`], client);
    expect(result.body.httpStatus).toBeNull();
  });
});

describe("sitemaps", () => {
  it("should shape feeds", async () => {
    const client = mockClient({
      getFeeds: async () => [
        {
          Url: `${SITE}sitemap.xml`,
          Type: "Sitemap",
          Status: "Success",
          UrlCount: 5,
          Submitted: DATE,
          LastCrawled: DATE,
        },
      ],
    });
    const result = await run(["sitemaps", SITE], client);
    expect(result.body.sitemaps[0]).toMatchObject({
      url: `${SITE}sitemap.xml`,
      status: "Success",
      urlCount: 5,
      submittedAt: ISO,
      lastCrawledAt: ISO,
    });
  });

  it("should report an unset submission date and a zero size as null", async () => {
    const client = mockClient({
      getFeeds: async () => [
        {
          Url: `${SITE}sitemap.xml`,
          FileSize: 0,
          Submitted: "/Date(-11644473600000)/",
          LastCrawled: DATE,
        },
      ],
    });
    const result = await run(["sitemaps", SITE], client);
    expect(result.body.sitemaps[0]).toMatchObject({
      fileSize: null,
      submittedAt: null,
      lastCrawledAt: ISO,
    });
  });
});

describe("performance", () => {
  const rows = [
    {
      Query: "bing",
      Date: "/Date(1768435200000)/",
      Impressions: 100,
      Clicks: 10,
      AvgImpressionPosition: 2,
    },
    {
      Query: "bing",
      Date: "/Date(1769040000000)/", // 2026-01-22
      Impressions: 300,
      Clicks: 10,
      AvgImpressionPosition: 4,
    },
    {
      Query: "other",
      Date: DATE,
      Impressions: 50,
      Clicks: 0,
      AvgImpressionPosition: 9,
    },
  ];

  it("should aggregate queries with weighted position and sort by impressions", async () => {
    const client = mockClient({
      getQueryStats: async () => rows,
    });
    const result = await run(["performance", SITE], client);
    expect(client.getQueryStats).toHaveBeenCalledWith(SITE);
    expect(result.body.rows).toEqual([
      {
        query: "bing",
        impressions: 400,
        clicks: 20,
        ctr: 0.05,
        averagePosition: 3.5,
      },
      {
        query: "other",
        impressions: 50,
        clicks: 0,
        ctr: 0,
        averagePosition: 9,
      },
    ]);
  });

  it("should filter by date and use page stats for the page dimension", async () => {
    const client = mockClient({ getPageStats: async () => rows });
    const result = await run(
      [
        "performance",
        SITE,
        "--dimension",
        "page",
        "--start-date",
        "2026-01-20",
      ],
      client,
    );
    expect(client.getPageStats).toHaveBeenCalledWith(SITE);
    const body = result.body;
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]).toMatchObject({ page: "bing", impressions: 300 });
  });
});
