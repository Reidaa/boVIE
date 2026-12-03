/**
 * Board configuration and minimal projections of the Workday CXS API.
 *
 * `parseBoard` reads one entry of WORKDAY_BOARDS. The response schemas keep only the fields
 * the collector uses and ignore the rest. See docs/workday-api.md for the request contract.
 */
import { z } from "zod";

/** One company career site, e.g. https://example.wd1.myworkdayjobs.com/Careers, and its API location. */
export interface Board {
  url: string;
  company: string;
  /** Sent unchanged in the job list request; empty collects every job on the board. */
  searchText: string;
  /** Sent unchanged in the job list request; empty collects every job on the board. */
  appliedFacets: Record<string, string[]>;
  origin: string;
  tenant: string;
  site: string;
  /** `<tenant>/<site>`, the prefix of every source offer ID of this board. */
  name: string;
  apiUrl: string;
}

const CAREER_SITE = "Expected https://<tenant>.<wdN>.myworkdayjobs.com/<site>";

/** The URL rule as a pattern, so the JSON Schema can check it too. The transform checks it again. */
const CAREER_SITE_PATTERN = /^https:\/\/[A-Za-z0-9-]+\.[A-Za-z0-9-]+\.myworkdayjobs\.com\/+[^/?#]/;

/** A Workday career site URL, parsed: https://<tenant>.<wdN>.myworkdayjobs.com/<site>, at most 2083 characters. */
const careerSiteUrl = z
  .string()
  .max(2083)
  .regex(CAREER_SITE_PATTERN, CAREER_SITE)
  .meta({
    description:
      "The public career site, https://<tenant>.<wdN>.myworkdayjobs.com/<site>. A locale may precede the site.",
    examples: ["https://thales.wd3.myworkdayjobs.com/Careers"],
  })
  .transform((value, context) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      context.addIssue({ code: "custom", message: "Input should be a valid URL" });
      return z.NEVER;
    }
    const labels = url.hostname.split(".");
    if (
      url.protocol !== "https:" ||
      labels.length !== 4 ||
      labels[2] !== "myworkdayjobs" ||
      labels[3] !== "com" ||
      !url.pathname.replace(/^\/+|\/+$/g, "")
    ) {
      context.addIssue({ code: "custom", message: CAREER_SITE });
      return z.NEVER;
    }
    return url;
  });

/** One entry of WORKDAY_BOARDS. Unknown keys are rejected. */
export const boardSchema = z
  .strictObject({
    url: careerSiteUrl,
    company: z.string().min(1).meta({ description: "The company name shown in Discord." }),
    searchText: z
      .string()
      .default("")
      .meta({ description: "Sent unchanged in the job list request. Empty matches every job." }),
    appliedFacets: z.record(z.string(), z.array(z.string())).default({}).meta({
      description:
        "Sent unchanged in the job list request: facet parameter to value IDs, read from the `facets` of a job list response. Empty matches every job.",
    }),
  })
  .transform(({ url, company, searchText, appliedFacets }): Board => {
    const tenant = url.hostname.split(".")[0]!;
    // A locale may precede the site: /en-US/<site>.
    const site = url.pathname.replace(/\/+$/, "").split("/").at(-1)!;
    const origin = `https://${url.hostname}`;
    return {
      url: url.href,
      company,
      searchText,
      appliedFacets,
      origin,
      tenant,
      site,
      name: `${tenant}/${site}`,
      apiUrl: `${origin}/wday/cxs/${tenant}/${site}`,
    };
  });

/** The whole WORKDAY_BOARDS value: a non-empty list of boards. */
export const boardsSchema = z
  .array(boardSchema)
  .min(1)
  .meta({ title: "Workday boards", description: "The career sites that collector-workday scans (WORKDAY_BOARDS)." });

/**
 * The JSON Schema of the WORKDAY_BOARDS value, for editors and for checks outside the app.
 * `boards.schema.json` holds its output; `pnpm --filter @bovie/collector-workday schema` rewrites it.
 */
export function boardsJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(boardsSchema, { io: "input" });
}

/** Validate one board configuration. Throws a ZodError. */
export function parseBoard(input: unknown): Board {
  return boardSchema.parse(input);
}

/** One entry of a search page. `collectBoard` validates each entry alone and skips a malformed one. */
export const postingSchema = z.object({
  title: z.string(),
  externalPath: z.string().refine((path) => path.startsWith("/job/") && !path.includes(".."), {
    message: "Unexpected Workday job path",
  }),
});

export type Posting = z.output<typeof postingSchema>;

/** The ID Workday finds a job by: the last segment of its path. The location segment is ignored. */
export function jobId(posting: Posting): string {
  return posting.externalPath.split("/").at(-1)!;
}

export const searchResponseSchema = z.object({
  // Set only on the first page; later pages return 0.
  total: z.number().int().min(0),
  // Validated one by one with postingSchema, so one malformed entry does not fail the page.
  jobPostings: z.array(z.unknown()),
});

const optionalText = z
  .string()
  .nullish()
  .transform((value) => value ?? null);

export const jobDetailSchema = z.object({
  title: z.string(),
  jobPostingId: z.string(),
  posted: z.boolean(),
  location: optionalText,
  additionalLocations: z.array(z.string()).default([]),
  startDate: optionalText,
  endDate: optionalText,
  timeType: optionalText,
  jobReqId: optionalText,
  jobRequisitionLocation: z
    .object({
      country: z
        .object({ alpha2Code: optionalText })
        .nullish()
        .transform((value) => value ?? null),
    })
    .nullish()
    .transform((value) => value ?? null),
});

export type JobDetail = z.output<typeof jobDetailSchema>;

export const detailResponseSchema = z.object({
  jobPostingInfo: jobDetailSchema,
});
