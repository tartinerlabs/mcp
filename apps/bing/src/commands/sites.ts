import type { BingClient } from "../bing/client.ts";

/** The sites in the key's Bing Webmaster Tools account and whether each is verified. */
export async function listSites(client: BingClient) {
  const sites = (await client.getUserSites()).map((site) => ({
    siteUrl: site.Url ?? null,
    isVerified: site.IsVerified ?? null,
  }));
  return {
    sites,
    ...(sites.length === 0 && {
      note: "No sites found. Add and verify a site in Bing Webmaster Tools, or use the API key of a different Bing account.",
    }),
  };
}
