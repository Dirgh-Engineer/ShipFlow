import Client from "../client";
import { redirect } from "next/navigation";
import { demo, get, hasGuard } from "../../lib/session";
export default async function Page({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  const path = (await params).path ?? [];
  const page = path[0] || "login";
  if (
    path.length > 1 ||
    ![
      "login",
      "register",
      "forgot",
      "privacy",
      "terms",
      "dashboard",
      "orders",
      "history",
      "stores",
      "templates",
      "packages",
      "senders",
      "employees",
      "audit",
      "security",
      "account",
    ].includes(page)
  )
    redirect("/login");
  const signed = !demo && hasGuard(await get("sessionGuard"));
  if (!demo && !signed && !["login", "register", "forgot"].includes(page))
    redirect("/login");
  const resume = page === "login" && signed;
  return <Client key={page} page={page} resume={resume} demo={demo} />;
}
