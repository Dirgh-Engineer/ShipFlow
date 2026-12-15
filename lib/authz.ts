import type { State } from "./model";

export type StaffRole = "Administrator" | "Shipping employee";
export type StaffRecord = {
  uid: string;
  name: string;
  role: StaffRole;
  stores: string[];
  status: "Pending" | "Active" | "Inactive";
  created: string;
  revokedAt: number;
};
export type StaffState = { staff?: Record<string, StaffRecord> };
export type EmployeeSummary = {
  email: string;
  name: string;
  role: string;
  stores: string[];
  status: string;
  created: string;
  lastLogin: string;
};
export function authorizedStores(s: State, role: string, email: string) {
  const connected = Object.keys(s.stores);
  if (role === "Owner") return connected;
  const profile = s.staff?.[email];
  if (
    profile &&
    (profile.status !== "Active" ||
      profile.uid !== s.identities[email] ||
      profile.role !== role)
  )
    return [];
  if (role === "Administrator") return connected;
  // Legacy employees receive no store data until explicitly assigned by the owner.
  return role === "Shipping employee"
    ? connected.filter((shop) => profile?.stores.includes(shop))
    : [];
}
export function canSignIn(
  s: State,
  org: string,
  uid: string,
  email: string,
  startedAt: number,
) {
  if (
    !email ||
    !uid ||
    s.identities[email] !== uid ||
    !Object.hasOwn(s.members, email)
  )
    return false;
  const role = s.members[email];
  if (role === "Owner") return org === uid;
  if (!["Administrator", "Shipping employee"].includes(role)) return false;
  const profile = s.staff?.[email];
  return (
    !!profile &&
    profile.uid === uid &&
    profile.status === "Active" &&
    profile.role === role &&
    profile.revokedAt < startedAt
  );
}
export function mayManageStaff(
  role: string,
  actor: string,
  target: string,
  existing?: string,
) {
  return (
    role === "Owner" &&
    actor.toLowerCase() !== target.toLowerCase() &&
    existing !== "Owner"
  );
}
