import * as z from "zod";
import { type BingClient, toIsoDate } from "../bing/client.ts";
import { pageUrlSchema, siteUrlSchema } from "../schemas/common.ts";

export const urlInfoSchema = z.object({
  siteUrl: siteUrlSchema,
  url: pageUrlSchema,
});

/**
 * Bing's index details for one URL of a verified site: discovery and last
 * crawl dates, HTTP status seen, document size and inbound anchor count.
 */
export async function getUrlInfo(
  client: BingClient,
  { siteUrl, url }: z.infer<typeof urlInfoSchema>,
) {
  const info = await client.getUrlInfo(siteUrl, url);
  const lastCrawledAt = toIsoDate(info?.LastCrawledDate);
  return {
    siteUrl,
    url: info?.Url ?? url,
    isPage: info?.IsPage ?? null,
    // Bing sends 0 when it has no status for the URL.
    httpStatus: info?.HttpStatus || null,
    discoveredAt: toIsoDate(info?.DiscoveryDate),
    lastCrawledAt,
    documentSize: info?.DocumentSize ?? null,
    anchorCount: info?.AnchorCount ?? null,
    totalChildUrlCount: info?.TotalChildUrlCount ?? null,
    ...(!lastCrawledAt && {
      note: "Bing reports no crawl for this URL, so it is probably not indexed yet.",
    }),
  };
}
