import { NextRequest, NextResponse } from "next/server";
import { accessGate } from "./lib/cloud-access";

// Intentionally match every pathname, including alternate RSC/prefetch paths.
// POST /api/webhooks is the only identity exception and verifies Shopify HMAC.
export async function proxy(request: NextRequest) {
  const who = await accessGate(
    request,
    {
      APP_URL: process.env.APP_URL,
      CF_ACCESS_TEAM_DOMAIN: process.env.CF_ACCESS_TEAM_DOMAIN,
      CF_ACCESS_AUD: process.env.CF_ACCESS_AUD,
      SHIPFLOW_DEMO: process.env.SHIPFLOW_DEMO,
    },
    (reason) => {
      console.warn(
        JSON.stringify({
          source: "shipflow.security",
          event: "proxy.denied",
          reason,
        }),
      );
    },
  );
  if (!who)
    return new NextResponse("Access denied", {
      status: 403,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "text/plain",
      },
    });
  const headers = new Headers(request.headers);
  for (const key of [
    "x-shipflow-email",
    "cf-access-authenticated-user-email",
    "cf-access-jwt-assertion",
    "x-nonce",
    "content-security-policy",
  ])
    headers.delete(key);
  if (who.email) headers.set("x-shipflow-email", who.email);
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
  if (who.cloud)
    response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
}
