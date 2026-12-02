import { Command } from "commander";
import * as z from "zod";
import pkg from "../package.json" with { type: "json" };
import { analyzePage, analyzeSchema } from "./commands/analyze.ts";
import { cruxSchema, queryCrux } from "./commands/crux.ts";
import {
  cruxHistorySchema,
  queryCruxHistory,
} from "./commands/crux-history.ts";
import type {
  PageSpeedClient,
  PageSpeedClientProvider,
} from "./google/client.ts";
import { classifyError } from "./utils/errors.ts";

/** Validates the arguments, ending the command with `[invalid_input]` when they fail. */
function parseInput<T>(schema: z.ZodType<T>, input: unknown, command: Command) {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  return command.error(`[invalid_input] ${z.prettifyError(parsed.error)}`);
}

/** The options every Chrome UX Report command takes. */
function cruxOptions(command: Command): Command {
  return command
    .option("--url <url>", "a single page URL; give either this or --origin")
    .option(
      "--origin <origin>",
      "a whole site, such as https://example.com; give either this or --url",
    )
    .option(
      "--form-factor <type>",
      "PHONE, DESKTOP or TABLET (default: all devices together)",
    )
    .option(
      "--metrics <names...>",
      "largest_contentful_paint, interaction_to_next_paint, cumulative_layout_shift, " +
        "first_contentful_paint, experimental_time_to_first_byte (default: all)",
    );
}

/**
 * The command-line program. Results are JSON on stdout; errors go to stderr,
 * and a failure exits with code 1.
 */
export function createProgram(getClient: PageSpeedClientProvider): Command {
  async function run(
    command: Command,
    task: (client: PageSpeedClient) => Promise<unknown>,
  ) {
    let result: unknown;
    try {
      result = await task(await getClient());
    } catch (error) {
      const { kind, message } = classifyError(error);
      return command.error(`[${kind}] ${message}`);
    }
    console.log(JSON.stringify(result, null, 2));
  }

  const program = new Command()
    .name("pagespeed")
    .description(
      "PageSpeed Insights lab results and Chrome UX Report field data. " +
        "Reads the Google API key from GOOGLE_API_KEY.",
    )
    .version(pkg.version);

  program
    .command("analyze")
    .description(
      "Run Lighthouse on a public URL through PageSpeed Insights: category scores (0-100), lab metrics " +
        "(LCP, CLS, TBT, FCP, Speed Index) and the failing audits per category, ranked by estimated savings. " +
        "A run takes 10-60 seconds. This is lab data from one emulated load; for real-user data use crux.",
    )
    .argument("<url>", "the page to analyse")
    .option("--strategy <device>", "mobile or desktop (default mobile)")
    .option(
      "--categories <names...>",
      "performance, accessibility, best-practices, seo (default performance)",
    )
    .option(
      "--max-findings <n>",
      "failing audits to return per category, 1-50 (default 10)",
    )
    .action(async (url: string, options: object, command: Command) => {
      const input = parseInput(analyzeSchema, { url, ...options }, command);
      await run(command, (client) => analyzePage(client, input));
    });

  cruxOptions(
    program
      .command("crux")
      .description(
        "Real-user Core Web Vitals from the Chrome UX Report for a URL or a whole origin: the 75th percentile, " +
          "its rating (good / needs_improvement / poor) and the share of page loads in each band, over the last " +
          "28 days. LCP, INP, FCP and TTFB are in milliseconds; CLS is unitless. Pages with too little Chrome " +
          "traffic have no data; try the origin instead.",
      ),
  ).action(async (options: object, command: Command) => {
    const input = parseInput(cruxSchema, options, command);
    await run(command, (client) => queryCrux(client, input));
  });

  cruxOptions(
    program
      .command("crux-history")
      .description(
        "Weekly trend of real-user Core Web Vitals from the CrUX History API for a URL or a whole origin: " +
          "the 75th percentile per week, oldest first, each a rolling 28-day window (null where data is missing). " +
          "Updated every Monday.",
      ),
  )
    .option("--weeks <n>", "weekly data points, 1-40 (default 25)")
    .action(async (options: object, command: Command) => {
      const input = parseInput(cruxHistorySchema, options, command);
      await run(command, (client) => queryCruxHistory(client, input));
    });

  return program;
}
