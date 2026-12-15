import type { State } from "./model";

export type StaffRole = "Administrator" | "Shipping employee";
export type StaffRecord = {
  uid: string;
  name: string;
  role: StaffRole;
  stores: string[];
  status: "Pending" | "Active" | "Inactive" | "Revoked";
  created: string;
  revokedAt: number;
  inviteDigest?: string;
  expiresAt?: number;
  acceptedAt?: string;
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
  expiresAt?: number;
  acceptedAt?: string;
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
// Authorize both the active membership and any pending/inactive staff record.
// A matching email alone cannot authorize reassignment of a protected UID.
export function mayManageStaff(
  s: State,
  org: string,
  role: string,
  actor: string,
  target: string,
  requested?: string,
  resolvedUid?: string,
) {
  if (
    !["Owner", "Administrator"].includes(role) ||
    actor.toLowerCase() === target.toLowerCase()
  )
    return false;
  const existing = s.members[target],
    profile = s.staff?.[target];
  if (existing === "Owner" || requested === "Owner") return false;
  if (
    role === "Administrator" &&
    [existing, profile?.role, requested].some(
      (r) => r !== undefined && r !== "Shipping employee",
    )
  )
    return false;
  const ids = [resolvedUid, s.identities[target], profile?.uid].filter(Boolean);
  if (new Set(ids).size > 1) return false;
  const uid = ids[0];
  if (!uid) return true;
  return (
    uid !== org &&
    uid !== s.identities[actor] &&
    !Object.entries(s.identities).some(
      ([email, id]) => email !== target && id === uid,
    ) &&
    !Object.entries(s.staff ?? {}).some(
      ([email, record]) => email !== target && record.uid === uid,
    )
  );
}
