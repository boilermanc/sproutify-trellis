import { adminClient, type requireTrellisUser } from "./posthog.ts";

type Actor = Exclude<Awaited<ReturnType<typeof requireTrellisUser>>, Response>;

// Use the operator resolved by requireTrellisUser. Never trust an assignment from the caller.
export async function findReportingBranch(actor: Actor, branchId: string) {
  const hub = adminClient();
  if (!["owner", "admin"].includes(actor.role)) {
    const { data: assignment, error } = await hub.from("trellis_user_branches")
      .select("id").eq("trellis_user_id", actor.operatorId).eq("branch_id", branchId).maybeSingle();
    if (error) throw error;
    if (!assignment) return null;
  }
  const { data: branch, error } = await hub.from("branches")
    .select("id,slug,spoke_connection_id").eq("id", branchId).eq("is_active", true).maybeSingle();
  if (error) throw error;
  return branch;
}
