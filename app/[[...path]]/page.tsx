import Client from "../client";
import { demo } from "../../lib/session";
export default async function Page({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  return (
    <Client
      key={(await params).path?.[0] || "home"}
      page={(await params).path?.[0] || "home"}
      demo={demo}
    />
  );
}
