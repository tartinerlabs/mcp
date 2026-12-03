import * as z from "zod";
import { type BingClient, toIsoDate } from "../bing/client.ts";
import { siteUrlSchema } from "../schemas/common.ts";

export const siteSchema = z.object({ siteUrl: siteUrlSchema });

/**
 * Bing's daily crawl statistics for a verified site: pages crawled, crawl
 * errors by cause, indexed pages and inbound links.
 */
export async function getCrawlStats(
  client: BingClient,
  { siteUrl }: z.infer<typeof siteSchema>,
) {
  const rows = await client.getCrawlStats(siteUrl);
  const stats = rows.map((row) => ({
    date: toIsoDate(row.Date),
    crawledPages: row.CrawledPages ?? null,
    crawlErrors: row.CrawlErrors ?? null,
    inIndex: row.InIndex ?? null,
    inLinks: row.InLinks ?? null,
    code2xx: row.Code2xx ?? null,
    code301: row.Code301 ?? null,
    code302: row.Code302 ?? null,
    code4xx: row.Code4xx ?? null,
    code5xx: row.Code5xx ?? null,
    allOtherCodes: row.AllOtherCodes ?? null,
    blockedByRobotsTxt: row.BlockedByRobotsTxt ?? null,
    connectionTimeout: row.ConnectionTimeout ?? null,
    dnsFailures: row.DnsFailures ?? null,
    containsMalware: row.ContainsMalware ?? null,
  }));
  return {
    siteUrl,
    stats,
    ...(stats.length === 0 && {
      note: "Bing has no crawl statistics for this site yet.",
    }),
  };
}
