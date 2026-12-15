import Client from "../client";
import { demo, get } from "../../lib/session";
export default async function Page({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  const page = (await params).path?.[0] || "home";
  const resume =
    !demo &&
    (page === "home" || page === "login") &&
    !!(await get("sessionGuard"));
  return <Client key={page} page={page} resume={resume} demo={demo} />;
}
