import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { createProgram } from "../src/cli.ts";
import type {
  CruxHistoryResponse,
  CruxRecordResponse,
  LighthouseResult,
  PageSpeedClient,
  PageSpeedClientProvider,
} from "../src/google/client.ts";
import { ConfigurationError, GoogleApiError } from "../src/utils/errors.ts";

/** Runs the CLI against a client provider, capturing stdout, stderr and the exit code. */
async function runWith(args: string[], getClient: PageSpeedClientProvider) {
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

/** Runs the CLI with a mocked client. */
function run(args: string[], client: Partial<PageSpeedClient> = {}) {
  const notMocked = () => Promise.reject(new Error("not mocked"));
  return runWith(args, () => ({
    runPagespeed: notMocked,
    queryRecord: notMocked,
    queryHistoryRecord: notMocked,
    ...client,
  }));
}

/** A provider for a machine with no GOOGLE_API_KEY. */
const noKey: PageSpeedClientProvider = () => {
  throw new ConfigurationError("GOOGLE_API_KEY is not set.");
};

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

// Trimmed from Lighthouse 13.5's sample report (core/test/results/sample_v2.json).
const lighthouseResult: LighthouseResult = JSON.parse(
  readFileSync(new URL("./fixtures/lighthouse.json", import.meta.url), "utf8"),
);

const period = {
  firstDate: { year: 2026, month: 9, day: 20 },
  lastDate: { year: 2026, month: 10, day: 17 },
};

const record: CruxRecordResponse = {
  record: {
    key: { origin: "https://example.com", formFactor: "PHONE" },
    metrics: {
      largest_contentful_paint: {
        histogram: [
          { start: 0, end: 2500, density: 0.8 },
          { start: 2500, end: 4000, density: 0.12 },
          { start: 4000, density: 0.08 },
        ],
        percentiles: { p75: 2100 },
      },
      interaction_to_next_paint: {
        histogram: [
          { start: 0, end: 200, density: 0.7 },
          { start: 200, end: 500, density: 0.2 },
          { start: 500, density: 0.1 },
        ],
        percentiles: { p75: 250 },
      },
      cumulative_layout_shift: {
        histogram: [
          { start: "0.00", end: "0.10", density: 0.6 },
          { start: "0.10", end: "0.25", density: 0.25 },
          { start: "0.25", density: 0.15 },
        ],
        percentiles: { p75: "0.27" },
      },
    },
    collectionPeriod: period,
  },
};

const history: CruxHistoryResponse = {
  record: {
    key: { origin: "https://example.com" },
    metrics: {
      largest_contentful_paint: {
        percentilesTimeseries: { p75s: [2300, null, 2100] },
      },
      cumulative_layout_shift: {
        percentilesTimeseries: { p75s: ["0.05", "0.04", "0.03"] },
      },
    },
    collectionPeriods: [
      {
        firstDate: { year: 2026, month: 9, day: 6 },
        lastDate: { year: 2026, month: 10, day: 3 },
      },
      {
        firstDate: { year: 2026, month: 9, day: 13 },
        lastDate: { year: 2026, month: 10, day: 10 },
      },
      period,
    ],
  },
};

describe("program", () => {
  it("should print its version", async () => {
    const result = await run(["--version"]);
    expect(result).toMatchObject({ exitCode: 0, stdout: `${pkg.version}\n` });
  });

  it("should offer exactly the three commands", () => {
    const names = createProgram(noKey).commands.map((command) =>
      command.name(),
    );
    expect(names.sort()).toEqual(["analyze", "crux", "crux-history"]);
  });

  it("should show help without an API key", async () => {
    const result = await runWith(["--help"], noKey);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("GOOGLE_API_KEY");
  });

  it("should report a missing API key and exit with code 1", async () => {
    const result = await runWith(
      ["crux", "--origin", "https://example.com"],
      noKey,
    );
    expect(result).toMatchObject({
      exitCode: 1,
      stdout: "",
      stderr: expect.stringContaining(
        "[unavailable] GOOGLE_API_KEY is not set.",
      ),
    });
  });
});

describe("input validation", () => {
  it.each([
    ["a non-URL", ["example.com"], "http:// or https:// URL"],
    ["an ftp URL", ["ftp://example.com/"], "http:// or https:// URL"],
    [
      "an unknown strategy",
      ["https://example.com/", "--strategy", "tablet"],
      "strategy",
    ],
    [
      "an unknown category",
      ["https://example.com/", "--categories", "pwa"],
      "categories",
    ],
    [
      "a duplicated category",
      ["https://example.com/", "--categories", "seo", "seo"],
      "only once",
    ],
    [
      "max-findings above 50",
      ["https://example.com/", "--max-findings", "51"],
      "maxFindings",
    ],
    [
      "a max-findings that is not a number",
      ["https://example.com/", "--max-findings", "ten"],
      "maxFindings",
    ],
  ])("should reject %s for analyze", async (_label, args, expected) => {
    const runPagespeed = vi.fn();
    const result = await run(["analyze", ...args], { runPagespeed });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[invalid_input]");
    expect(result.stderr).toContain(expected);
    expect(runPagespeed).not.toHaveBeenCalled();
  });

  it.each([
    ["neither url nor origin", [], "exactly one of url or origin"],
    [
      "both url and origin",
      ["--url", "https://example.com/a", "--origin", "https://example.com"],
      "exactly one of url or origin",
    ],
    [
      "an origin with a path",
      ["--origin", "https://example.com/blog"],
      "scheme and host only",
    ],
    [
      "an origin with a query",
      ["--origin", "https://example.com/?a=1"],
      "scheme and host only",
    ],
    [
      "an unknown form factor",
      ["--origin", "https://example.com", "--form-factor", "WATCH"],
      "formFactor",
    ],
    [
      "an unknown metric",
      ["--origin", "https://example.com", "--metrics", "first_input_delay"],
      "metrics",
    ],
  ])("should reject %s for crux", async (_label, args, expected) => {
    const result = await run(["crux", ...args]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[invalid_input]");
    expect(result.stderr).toContain(expected);
  });

  it.each([
    ["zero weeks", "0"],
    ["more than 40 weeks", "41"],
  ])("should reject %s for crux-history", async (_label, weeks) => {
    const result = await run([
      "crux-history",
      "--origin",
      "https://example.com",
      "--weeks",
      weeks,
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("weeks");
  });
});

describe("analyze", () => {
  it("should request the given strategy and categories", async () => {
    const runPagespeed = vi.fn().mockResolvedValue({ lighthouseResult });
    await run(
      [
        "analyze",
        "https://example.com/",
        "--strategy",
        "desktop",
        "--categories",
        "performance",
        "seo",
      ],
      { runPagespeed },
    );
    expect(runPagespeed).toHaveBeenCalledWith({
      url: "https://example.com/",
      strategy: "desktop",
      categories: ["performance", "seo"],
    });
  });

  it("should default to mobile and performance only", async () => {
    const runPagespeed = vi.fn().mockResolvedValue({ lighthouseResult });
    await run(["analyze", "https://example.com/"], { runPagespeed });
    expect(runPagespeed).toHaveBeenCalledWith({
      url: "https://example.com/",
      strategy: "mobile",
      categories: ["performance"],
    });
  });

  it("should summarise scores, lab metrics and the costliest failing audits", async () => {
    const runPagespeed = vi.fn().mockResolvedValue({ lighthouseResult });
    const result = await run(
      [
        "analyze",
        "https://example.com/",
        "--categories",
        "performance",
        "seo",
        "--max-findings",
        "4",
      ],
      { runPagespeed },
    );
    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout);
    expect(body.strategy).toBe("mobile");
    expect(body.lighthouseVersion).toBe("13.5.0");
    expect(body.scores).toEqual({ performance: 32, seo: 75 });
    expect(body.labMetrics.map((m: { acronym: string }) => m.acronym)).toEqual([
      "FCP",
      "LCP",
      "TBT",
      "CLS",
      "SI",
    ]);
    expect(body.labMetrics[1]).toMatchObject({
      id: "largest-contentful-paint",
      // Lighthouse separates value and unit with a non-breaking space.
      displayValue: "10.9 s",
      score: 0,
    });
    expect(body.findings.performance.map((f: { id: string }) => f.id)).toEqual([
      "cache-insight",
      "image-delivery-insight",
      "mainthread-work-breakdown",
      "render-blocking-insight",
    ]);
    expect(body.findings.performance[0].metricSavings).toEqual({ LCP: 3600 });
    expect(body.findings.seo.map((f: { id: string }) => f.id)).toEqual([
      "meta-description",
      "crawlable-anchors",
      "image-alt",
    ]);
  });

  it("should report a missing Lighthouse result as unexpected", async () => {
    const runPagespeed = vi.fn().mockResolvedValue({});
    const result = await run(["analyze", "https://example.com/"], {
      runPagespeed,
    });
    expect(result).toMatchObject({
      exitCode: 1,
      stdout: "",
      stderr: expect.stringContaining("[unexpected]"),
    });
  });

  it("should report a Lighthouse runtime error instead of empty scores", async () => {
    const runPagespeed = vi.fn().mockResolvedValue({
      lighthouseResult: {
        ...lighthouseResult,
        runtimeError: {
          code: "FAILED_DOCUMENT_REQUEST",
          message: "Lighthouse was unable to reliably load the page.",
        },
      },
    });
    const result = await run(["analyze", "https://example.com/"], {
      runPagespeed,
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[unexpected]");
    expect(result.stderr).toContain("FAILED_DOCUMENT_REQUEST");
  });
});

describe("crux", () => {
  it("should query an origin with the default metrics", async () => {
    const queryRecord = vi.fn().mockResolvedValue(record);
    await run(
      ["crux", "--origin", "https://Example.com/", "--form-factor", "PHONE"],
      { queryRecord },
    );
    expect(queryRecord).toHaveBeenCalledWith(
      { origin: "https://example.com" },
      {
        formFactor: "PHONE",
        metrics: [
          "largest_contentful_paint",
          "interaction_to_next_paint",
          "cumulative_layout_shift",
          "first_contentful_paint",
          "experimental_time_to_first_byte",
        ],
      },
    );
  });

  it("should rate each p75 by the histogram's thresholds", async () => {
    const queryRecord = vi.fn().mockResolvedValue(record);
    const result = await run(["crux", "--url", "https://example.com/page"], {
      queryRecord,
    });
    const body = JSON.parse(result.stdout);
    expect(body.collectionPeriod).toEqual({
      firstDate: "2026-09-20",
      lastDate: "2026-10-17",
    });
    expect(body.metrics).toEqual({
      largest_contentful_paint: {
        p75: 2100,
        rating: "good",
        good: 0.8,
        needsImprovement: 0.12,
        poor: 0.08,
      },
      interaction_to_next_paint: {
        p75: 250,
        rating: "needs_improvement",
        good: 0.7,
        needsImprovement: 0.2,
        poor: 0.1,
      },
      cumulative_layout_shift: {
        p75: 0.27,
        rating: "poor",
        good: 0.6,
        needsImprovement: 0.25,
        poor: 0.15,
      },
    });
  });

  it("should rate a p75 on a threshold in the better band", async () => {
    const { metrics } = record.record;
    const onThresholds: CruxRecordResponse = {
      record: {
        ...record.record,
        metrics: {
          largest_contentful_paint: {
            ...metrics.largest_contentful_paint,
            percentiles: { p75: 2500 },
          },
          interaction_to_next_paint: {
            ...metrics.interaction_to_next_paint,
            percentiles: { p75: 500 },
          },
          cumulative_layout_shift: {
            ...metrics.cumulative_layout_shift,
            percentiles: { p75: "0.10" },
          },
        },
      },
    };
    const queryRecord = vi.fn().mockResolvedValue(onThresholds);
    const result = await run(["crux", "--url", "https://example.com/page"], {
      queryRecord,
    });
    const body = JSON.parse(result.stdout);
    expect(body.metrics.largest_contentful_paint.rating).toBe("good");
    expect(body.metrics.interaction_to_next_paint.rating).toBe(
      "needs_improvement",
    );
    expect(body.metrics.cumulative_layout_shift.rating).toBe("good");
  });

  it("should explain a 404 as missing field data", async () => {
    const queryRecord = vi.fn().mockRejectedValue(
      new GoogleApiError(404, {
        error: {
          code: 404,
          message: "chrome ux report data not found",
          status: "NOT_FOUND",
        },
      }),
    );
    const result = await run(
      ["crux", "--url", "https://example.com/rare-page"],
      { queryRecord },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("[not_found]");
    expect(result.stderr).toContain("Try the origin");
  });
});

describe("crux-history", () => {
  it("should pass weeks as collectionPeriodCount", async () => {
    const queryHistoryRecord = vi.fn().mockResolvedValue(history);
    await run(
      [
        "crux-history",
        "--origin",
        "https://example.com",
        "--weeks",
        "3",
        "--metrics",
        "largest_contentful_paint",
      ],
      { queryHistoryRecord },
    );
    expect(queryHistoryRecord).toHaveBeenCalledWith(
      { origin: "https://example.com" },
      {
        formFactor: undefined,
        metrics: ["largest_contentful_paint"],
        collectionPeriodCount: 3,
      },
    );
  });

  it("should return weekly p75s with numeric CLS and nulls for gaps", async () => {
    const queryHistoryRecord = vi.fn().mockResolvedValue(history);
    const result = await run(
      ["crux-history", "--origin", "https://example.com"],
      { queryHistoryRecord },
    );
    expect(JSON.parse(result.stdout)).toEqual({
      key: { origin: "https://example.com" },
      weekEnding: ["2026-10-03", "2026-10-10", "2026-10-17"],
      p75s: {
        largest_contentful_paint: [2300, null, 2100],
        cumulative_layout_shift: [0.05, 0.04, 0.03],
      },
    });
  });
});
