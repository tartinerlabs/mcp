import {
  memorySkillFiles,
  SkillsExtension,
} from "@modelcontextprotocol/server/ext/skills";

/**
 * Skills served over MCP's skills extension (`skill://<name>/SKILL.md`).
 * Inline rather than read from disk, so the Vercel bundle needs no extra files.
 */
const REVIEW_SEARCH_PERFORMANCE = `---
name: review-search-performance
description: Review a Google Search Console property's search performance with this server's tools. Use when asked why traffic dropped or grew, how a site is doing in Google Search, or what to improve next for SEO.
---

# Review search performance

Work from the user's own Search Console data. Report numbers as the tools return them; do not estimate.

## 1. Pick the property

Call \`list_sites\` unless the user named one. Use the \`siteUrl\` exactly as listed (\`sc-domain:example.com\` and \`https://example.com/\` are different properties). If several match, ask which one.

## 2. See what changed

Call \`compare_periods\` with \`dateRange: "last28Days"\` and \`comparison: "previousPeriod"\`, by \`query\`, then by \`page\`. For seasonal sites, or when the user asks about the year, use \`comparison: "previousYear"\`.

- A drop spread across many queries points to a site-wide cause (indexing, a Google update, seasonality).
- A drop on a few pages points to those pages: inspect them in step 4.
- Repeat with \`scope: "generativeAi"\` (by page) to see AI Overviews and AI Mode separately.
- To separate brand demand from the rest, filter \`brandedClassification\` with \`BRANDED\` or \`NON_BRANDED\` (never together with a query filter).

## 3. Find opportunities

Call \`find_opportunities\` for the same period, by \`query\` and by \`page\`.

- \`strikingDistance\`: positions 4 to 20 by default. Suggest content and internal-link work on these.
- \`ctrGaps\`: first-page rows clicked less than the property's own curve predicts. Suggest title and snippet changes.

## 4. Check indexing

For the pages that lost the most clicks, call \`inspect_url\` (2,000 inspections per property per day, so inspect only the pages that matter). Look at the verdict, coverage state, Google's chosen canonical against the user's, and robots.txt and fetch state. Call \`list_sitemaps\` and flag sitemaps with errors or an old download date.

## 5. Report

Lead with the answer to the user's question, then:

1. What changed, with the numbers (clicks, impressions, CTR, position) for both periods.
2. The likely cause, and what in the data supports it. Say when the data cannot tell.
3. The few changes worth making first, each naming the query or page it applies to.

Use \`search_analytics\` for anything the steps above do not cover, such as a breakdown by country, device or date.
`;

export const skills = await SkillsExtension.load(
  memorySkillFiles({
    "review-search-performance/SKILL.md": REVIEW_SEARCH_PERFORMANCE,
  }),
  { strict: true },
);
