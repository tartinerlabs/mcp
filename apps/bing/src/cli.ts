import { Command } from "commander";
import * as z from "zod";
import pkg from "../package.json" with { type: "json" };
import type { BingClient, BingClientProvider } from "./bing/client.ts";
import { crawlIssuesSchema, getCrawlIssues } from "./commands/crawl-issues.ts";
import { getCrawlStats, siteSchema } from "./commands/crawl-stats.ts";
import { getPerformance, performanceSchema } from "./commands/performance.ts";
import { listSitemaps } from "./commands/sitemaps.ts";
import { listSites } from "./commands/sites.ts";
import { getUrlInfo, urlInfoSchema } from "./commands/url-info.ts";
import { classifyError } from "./utils/errors.ts";

const SITE_URL = "the verified site URL exactly as the sites command prints it";

/** Validates the arguments, ending the command with `[invalid_input]` when they fail. */
function parseInput<T>(schema: z.ZodType<T>, input: unknown, command: Command) {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  return command.error(`[invalid_input] ${z.prettifyError(parsed.error)}`);
}

/**
 * The command-line program. Results are JSON on stdout; errors go to stderr,
 * and a failure exits with code 1.
 */
export function createProgram(getClient: BingClientProvider): Command {
  async function run(
    command: Command,
    task: (client: BingClient) => Promise<unknown>,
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
    .name("bing")
    .description(
      "Read-only Bing Webmaster Tools data for the account that owns the API key in BING_API_KEY.",
    )
    .version(pkg.version);

  program
    .command("sites")
    .description(
      "List the sites in the account and whether each is verified. Use the URL as <site-url> in the other commands.",
    )
    .action(async (_options: object, command: Command) => {
      await run(command, listSites);
    });

  program
    .command("url-info")
    .description(
      "Bing's index details for one URL of a verified site: discovery and last crawl dates, HTTP status seen, " +
        "document size and inbound anchor count.",
    )
    .argument("<site-url>", SITE_URL)
    .argument("<url>", "the absolute URL of a page on the site")
    .action(
      async (
        siteUrl: string,
        url: string,
        _options: object,
        command: Command,
      ) => {
        const input = parseInput(urlInfoSchema, { siteUrl, url }, command);
        await run(command, (client) => getUrlInfo(client, input));
      },
    );

  program
    .command("crawl-stats")
    .description(
      "Bing's daily crawl statistics for a verified site: pages crawled, crawl errors by cause (4xx, 5xx, DNS, " +
        "timeouts, robots.txt blocks), indexed pages and inbound links.",
    )
    .argument("<site-url>", SITE_URL)
    .action(async (siteUrl: string, _options: object, command: Command) => {
      const input = parseInput(siteSchema, { siteUrl }, command);
      await run(command, (client) => getCrawlStats(client, input));
    });

  program
    .command("crawl-issues")
    .description(
      "URLs of a verified site on which Bing found crawl problems, with the HTTP code, inbound link count and " +
        "an issues bit-flag value (Bing's CrawlIssues enumeration), most linked first.",
    )
    .argument("<site-url>", SITE_URL)
    .option("--limit <n>", "maximum number of rows, 1-500 (default 50)")
    .action(async (siteUrl: string, options: object, command: Command) => {
      const input = parseInput(
        crawlIssuesSchema,
        { siteUrl, ...options },
        command,
      );
      await run(command, (client) => getCrawlIssues(client, input));
    });

  program
    .command("sitemaps")
    .description(
      "List the sitemaps and feeds submitted to Bing for a verified site, with status, URL count, size and " +
        "submission and last crawl dates.",
    )
    .argument("<site-url>", SITE_URL)
    .action(async (siteUrl: string, _options: object, command: Command) => {
      const input = parseInput(siteSchema, { siteUrl }, command);
      await run(command, (client) => listSitemaps(client, input));
    });

  program
    .command("performance")
    .description(
      "Impressions, clicks, click-through rate and average position on Bing for a verified site, grouped by " +
        "query or by page and sorted by impressions. Bing reports its own recent window of data; the dates narrow it.",
    )
    .argument("<site-url>", SITE_URL)
    .option("--dimension <name>", "query or page (default query)")
    .option(
      "--start-date <date>",
      "only rows on or after this date (YYYY-MM-DD)",
    )
    .option(
      "--end-date <date>",
      "only rows on or before this date (YYYY-MM-DD)",
    )
    .option("--limit <n>", "maximum number of rows, 1-500 (default 50)")
    .action(async (siteUrl: string, options: object, command: Command) => {
      const input = parseInput(
        performanceSchema,
        { siteUrl, ...options },
        command,
      );
      await run(command, (client) => getPerformance(client, input));
    });

  return program;
}
