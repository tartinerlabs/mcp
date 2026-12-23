import * as z from "zod";

const DOMAIN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

/** YouTube, Instagram, TikTok or X profiles; Google documents no format beyond the prefix. */
const PLATFORM_PREFIX = "sc-creator-profile:";

function parseHttpUrl(value: string): URL | undefined {
  if (!URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === "https:" || url.protocol === "http:"
    ? url
    : undefined;
}

/**
 * A Search Console property: URL-prefix (`https://example.com/`), Domain
 * (`sc-domain:example.com`) or platform (`sc-creator-profile:tiktok.com/user/xyz`).
 */
export const siteUrlSchema = z
  .string()
  .trim()
  .refine(
    (value) => {
      if (value.startsWith("sc-domain:"))
        return DOMAIN.test(value.slice("sc-domain:".length));
      if (value.startsWith(PLATFORM_PREFIX))
        return /^\S+$/.test(value.slice(PLATFORM_PREFIX.length));
      return parseHttpUrl(value) !== undefined && value.endsWith("/");
    },
    {
      message:
        "siteUrl must be a Search Console property exactly as listed by list_sites: " +
        "a URL-prefix property such as https://www.example.com/ (with trailing slash), " +
        "a Domain property such as sc-domain:example.com " +
        "or a platform property such as sc-creator-profile:tiktok.com/user/xyz.",
    },
  )
  .describe(
    "Search Console property, exactly as returned by list_sites, e.g. https://www.example.com/, sc-domain:example.com or sc-creator-profile:tiktok.com/user/xyz",
  );

export const httpUrlSchema = z
  .string()
  .trim()
  .refine((value) => parseHttpUrl(value) !== undefined, {
    message: "Must be an absolute http:// or https:// URL.",
  });

function isRealDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, {
    message: "Dates must use the YYYY-MM-DD format.",
  })
  .refine(isRealDate, { message: "Not a valid calendar date." });

/** Whether `inspectionUrl` belongs to the Search Console property `siteUrl`. */
export function isUrlInProperty(
  inspectionUrl: string,
  siteUrl: string,
): boolean {
  if (siteUrl.startsWith("sc-domain:")) {
    const domain = siteUrl.slice("sc-domain:".length).toLowerCase();
    const host = parseHttpUrl(inspectionUrl)?.hostname.toLowerCase();
    return (
      host !== undefined && (host === domain || host.endsWith(`.${domain}`))
    );
  }
  return inspectionUrl.startsWith(siteUrl);
}

export const DATE_RANGE_PRESETS = [
  "last7Days",
  "last28Days",
  "last3Months",
  "last6Months",
  "last12Months",
  "last16Months",
] as const;

export type DateRangePreset = (typeof DATE_RANGE_PRESETS)[number];

/** Either a preset or an explicit `startDate`/`endDate` pair; combine with the refinements below. */
export const dateRangeFields = {
  startDate: dateSchema
    .optional()
    .describe(
      "Start date (inclusive), YYYY-MM-DD, Pacific Time. Use with endDate instead of dateRange.",
    ),
  endDate: dateSchema
    .optional()
    .describe(
      "End date (inclusive), YYYY-MM-DD, Pacific Time. Use with startDate instead of dateRange.",
    ),
  dateRange: z
    .enum(DATE_RANGE_PRESETS)
    .optional()
    .describe(
      "Preset ending on the latest day with final data, like the Search Console UI. Use instead of startDate/endDate.",
    ),
};

export interface DateRangeInput {
  startDate?: string;
  endDate?: string;
  dateRange?: DateRangePreset;
}

export function hasOneDateRange(input: DateRangeInput): boolean {
  return input.dateRange
    ? input.startDate === undefined && input.endDate === undefined
    : input.startDate !== undefined && input.endDate !== undefined;
}

export const oneDateRangeError = {
  message: "Give either dateRange or both startDate and endDate.",
  path: ["dateRange"],
};

export function isStartOnOrBeforeEnd(input: DateRangeInput): boolean {
  return (
    input.startDate === undefined ||
    input.endDate === undefined ||
    input.startDate <= input.endDate
  );
}

export const startAfterEndError = {
  message: "startDate must be on or before endDate.",
  path: ["startDate"],
};

// Values below follow https://developers.google.com/webmaster-tools/v1/searchanalytics/query
const FILTER_DIMENSIONS = [
  "country",
  "device",
  "page",
  "query",
  "searchAppearance",
  "brandedClassification",
] as const;
const OPERATORS = [
  "equals",
  "notEquals",
  "contains",
  "notContains",
  "includingRegex",
  "excludingRegex",
] as const;
export const SEARCH_TYPES = [
  "web",
  "image",
  "video",
  "news",
  "discover",
  "googleNews",
  "webMultimodal",
] as const;

export const filterSchema = z
  .object({
    dimension: z.enum(FILTER_DIMENSIONS),
    operator: z.enum(OPERATORS).default("equals"),
    expression: z
      .string()
      .min(1)
      .max(4096)
      .describe(
        "Value to match. country: ISO 3166-1 alpha-3 code (e.g. GBR); device: DESKTOP, MOBILE or TABLET; brandedClassification: BRANDED or NON_BRANDED (equals only); regex operators use RE2 syntax.",
      ),
  })
  .refine(
    (filter) =>
      filter.dimension !== "brandedClassification" ||
      (filter.operator === "equals" &&
        (filter.expression === "BRANDED" ||
          filter.expression === "NON_BRANDED")),
    {
      message:
        "brandedClassification filters must use equals with BRANDED or NON_BRANDED.",
      path: ["expression"],
    },
  );

/** Matches any of several exact values; the API supports only country and device. */
export const filterListSchema = z.object({
  dimension: z.enum(["country", "device"]),
  expressions: z
    .array(z.string().min(1).max(4096))
    .min(1)
    .max(1000)
    .describe(
      "Values to match, any of them. country: ISO 3166-1 alpha-3 codes (e.g. GBR, USA); device: DESKTOP, MOBILE or TABLET.",
    ),
});

/** The API refuses a dimension that is in both `filters` and `filterLists`. */
export function isDimensionFilteredOneWay(input: {
  filters?: readonly { dimension: string }[];
  filterLists?: readonly { dimension: string }[];
}): boolean {
  return !input.filterLists?.some((list) =>
    input.filters?.some((filter) => filter.dimension === list.dimension),
  );
}

export const dimensionFilteredTwiceError = {
  message: "Filter a dimension with either filters or filterLists, not both.",
  path: ["filterLists"],
};

/** The API refuses brandedClassification, as a filter or grouping, with a query filter. */
export function isBrandedWithoutQueryFilter(input: {
  filters?: readonly { dimension: string }[];
  dimensions?: readonly string[];
}): boolean {
  const filters = input.filters ?? [];
  return !(
    filters.some((filter) => filter.dimension === "query") &&
    (input.dimensions?.includes("brandedClassification") ||
      filters.some((filter) => filter.dimension === "brandedClassification"))
  );
}

export const brandedWithQueryFilterError = {
  message: "brandedClassification cannot be combined with a query filter.",
  path: ["filters"],
};

// https://developers.google.com/search/blog/2026/12/search-console-api-ai-platforms
const GENERATIVE_AI_TYPES: readonly string[] = [
  "web",
  "webMultimodal",
  "discover",
];

/** The first day with generative AI data. */
export const GENERATIVE_AI_START = "2026-05-18";

export const scopeSchema = z
  .enum(["overall", "generativeAi"])
  .optional()
  .describe(
    "overall (API default, includes generative AI features) or generativeAi: only AI Overviews and AI Mode " +
      "(counted together) for web and webMultimodal, or generative AI features in Discover. " +
      `generativeAi has no average position or query-level data; data starts ${GENERATIVE_AI_START}.`,
  );

interface ScopeInput {
  scope?: "overall" | "generativeAi";
  type?: string;
  filters?: readonly { dimension: string }[];
  dimensions?: readonly string[];
}

export function isGenerativeAiType(input: ScopeInput): boolean {
  return (
    input.scope !== "generativeAi" ||
    GENERATIVE_AI_TYPES.includes(input.type ?? "web")
  );
}

export const generativeAiTypeError = {
  message:
    "scope generativeAi is only supported for type web, webMultimodal or discover.",
  path: ["scope"],
};

/** Generative AI performance has no query-level breakdown. */
export function isGenerativeAiWithoutQuery(input: ScopeInput): boolean {
  return (
    input.scope !== "generativeAi" ||
    !(
      input.dimensions?.includes("query") ||
      input.filters?.some((filter) => filter.dimension === "query")
    )
  );
}

export const generativeAiQueryError = {
  message:
    "scope generativeAi has no query-level data; use page, country, device or date instead.",
  path: ["scope"],
};
