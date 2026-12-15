import { NextRequest, NextResponse } from "next/server";

// Enforce the configured origin and attach CSP only. Authorization lives in the API.
export function proxy(request: NextRequest) {
  const origin = process.env.APP_URL;
  const host = request.headers.get("host")?.toLowerCase();
  const denied = () =>
    new NextResponse("Access denied", {
      status: 403,
      headers: { "Cache-Control": "private, no-store" },
    });
  if (!origin || !URL.canParse(origin) || !host) return denied();
  const url = new URL(origin);
  if (url.origin !== origin) return denied();
  const cloud = url.protocol === "https:";
  if (cloud) {
    if (
      host !== url.host ||
      process.env.SHIPFLOW_DEMO === "true" ||
      (request.headers.get("x-forwarded-proto") ??
        request.nextUrl.protocol.slice(0, -1)) !== "https"
    )
      return denied();
  } else {
    const local = ["localhost", "127.0.0.1"];
    if (
      url.protocol !== "http:" ||
      request.nextUrl.protocol !== "http:" ||
      !local.includes(url.hostname) ||
      !local.some((h) => host === h + (url.port ? ":" + url.port : ""))
    )
      return denied();
  }
  const headers = new Headers(request.headers);
  for (const key of [
    "x-shipflow-email",
    "cf-access-authenticated-user-email",
    "cf-access-jwt-assertion",
    "x-nonce",
    "content-security-policy",
  ])
    headers.delete(key);

  const nonce = btoa(crypto.randomUUID());
  const policy = [
    "default-src 'self'",
    "script-src 'self' 'nonce-" +
      nonce +
      "' 'strict-dynamic'" +
      (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'" +
      (process.env.NODE_ENV === "development"
        ? " ws://localhost:* ws://127.0.0.1:*"
        : ""),
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  if (cloud)
    response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
}
