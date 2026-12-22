import { cors, requireTrellisUser } from "../_shared/posthog.ts";
import { findReportingBranch } from "../_shared/reporting-branch.ts";
import { createMorningBriefCountsHandler } from "./handler.mjs";

Deno.serve(createMorningBriefCountsHandler({
  cors,
  authorize: requireTrellisUser,
  findBranch: findReportingBranch,
  getSecret: () => Deno.env.get("MORNING_BRIEF_TRELLIS_COUNT_SECRET"),
}));
