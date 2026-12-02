import type * as z from "zod";
import { type BingClient, toIsoDate } from "../bing/client.ts";
import type { siteSchema } from "./crawl-stats.ts";

/**
 * The sitemaps and feeds submitted to Bing for a verified site, with status,
 * URL count, size and submission and last crawl dates.
 */
export async function listSitemaps(
  client: BingClient,
  { siteUrl }: z.infer<typeof siteSchema>,
) {
  const feeds = await client.getFeeds(siteUrl);
  const sitemaps = feeds.map((feed) => ({
    url: feed.Url ?? null,
    type: feed.Type ?? null,
    status: feed.Status ?? null,
    urlCount: feed.UrlCount ?? null,
    // Bing sends 0 when it has not recorded a size.
    fileSize: feed.FileSize || null,
    compressed: feed.Compressed ?? null,
    submittedAt: toIsoDate(feed.Submitted),
    lastCrawledAt: toIsoDate(feed.LastCrawled),
  }));
  return {
    siteUrl,
    sitemaps,
    ...(sitemaps.length === 0 && {
      note: "No sitemaps have been submitted to Bing for this site.",
    }),
  };
}
