import * as z from "zod";
import type { BingClient } from "../bing/client.ts";
import { limitSchema, siteUrlSchema } from "../schemas/common.ts";

export const crawlIssuesSchema = z.object({
  siteUrl: siteUrlSchema,
  limit: limitSchema,
});

/**
 * URLs of a verified site on which Bing found crawl problems, with the HTTP
 * code, inbound link count and an issues bit-flag value (Bing's CrawlIssues
 * enumeration), most linked first.
 */
export async function getCrawlIssues(
  client: BingClient,
  { siteUrl, limit }: z.infer<typeof crawlIssuesSchema>,
) {
  const rows = await client.getCrawlIssues(siteUrl);
  const issues = rows
    .map((row) => ({
      url: row.Url ?? null,
      httpCode: row.HttpCode ?? null,
      inLinks: row.InLinks ?? null,
      issues: row.Issues ?? null,
    }))
    .sort((a, b) => (b.inLinks ?? 0) - (a.inLinks ?? 0));
  return {
    siteUrl,
    total: issues.length,
    issues: issues.slice(0, limit),
    ...(issues.length === 0 && {
      note: "Bing reports no crawl issues for this site.",
    }),
  };
}
