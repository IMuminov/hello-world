export type Role = "owner" | "admin" | "member" | "viewer";

const RANK: Record<Role, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };

export function atLeast(role: Role, min: Role) {
  return RANK[role] >= RANK[min];
}

/** What each role may do. Keep checks in one place so the UI and server actions agree. */
export const can = {
  view: (_r: Role) => true,
  askCopilot: (_r: Role) => true,
  updateInsight: (r: Role) => atLeast(r, "member"),
  importData: (r: Role) => atLeast(r, "admin"),
  manageIntegrations: (r: Role) => atLeast(r, "admin"),
  editCostModel: (r: Role) => atLeast(r, "admin"),
  manageTeam: (r: Role) => atLeast(r, "admin"),
  manageOrganization: (r: Role) => atLeast(r, "owner"),
  grantOperatorAccess: (r: Role) => atLeast(r, "admin"),
  /** Driver pay and personal details (PLAN.md section 12). */
  viewDriverPay: (r: Role) => atLeast(r, "admin"),
};
