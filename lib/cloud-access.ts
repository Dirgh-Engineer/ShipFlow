// Cloudflare Access is the outer gate. The API must additionally validate the
// Supabase user, AAL and active membership and bind the verified email.
type Environment = {
  APP_URL?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  SHIPFLOW_DEMO?: string;
};
type JWK = JsonWebKey & { kid: string };
type KeySet = { issuer: string; expires: number; keys: JWK[] };
let cached: KeySet | undefined;
let pending: { issuer: string; result: Promise<KeySet> } | undefined;
const decoder = new TextDecoder("utf-8", { fatal: true });
const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
// Only fixed codes may reach the logger. Never log the request or caught error.
type Denial =
  | "origin_missing"
  | "origin_invalid"
  | "host_missing"
  | "host_mismatch"
  | "demo_enabled"
  | "scheme"
  | "team_missing"
  | "team_format"
  | "audience_missing"
  | "assertion_missing"
  | "assertion_format"
  | "jwt_header"
  | "keys_unavailable"
  | "key_unknown"
  | "key_import"
  | "signature"
  | "claims_format"
  | "issuer"
  | "token_type"
  | "audience"
  | "lifetime"
  | "identity"
  | "unexpected";
class AccessFailure extends Error {
  constructor(readonly code: Denial) {
    super();
  }
}
function reject(code: Denial): never {
  throw new AccessFailure(code);
}
function base64url(value: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(value)) reject("assertion_format");
  const decoded = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(decoded, (c) => c.charCodeAt(0));
}
function section(value: string, code: "jwt_header" | "claims_format") {
  try {
    const data = JSON.parse(decoder.decode(base64url(value)));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // Parser errors can contain raw JWT fragments.
  }
  return reject(code);
}
async function download(issuer: string): Promise<KeySet> {
  const r = await fetch(issuer + "/cdn-cgi/access/certs", {
    cache: "no-store",
    // Workers rejects redirect "error". Never follow a redirect to another key source.
    redirect: "manual",
    signal: AbortSignal.timeout(4000),
  });
  if (r.status !== 200 || r.redirected) throw Error();
  const { keys } = await r.json();
  if (!Array.isArray(keys) || !keys.length || keys.length > 32) throw Error();
  return { issuer, keys, expires: Date.now() + 60000 };
}
async function jwks(issuer: string) {
  // Cache only public signing keys. An unknown kid fails closed until refresh.
  if (cached?.issuer === issuer && Date.now() < cached.expires)
    return cached.keys;
  if (pending?.issuer !== issuer)
    pending = { issuer, result: download(issuer) };
  const request = pending;
  try {
    const value = await request.result;
    cached = value;
    return value.keys;
  } finally {
    if (pending === request) pending = undefined;
  }
}
async function verify(jwt: string, domain: string, aud: string) {
  if (!domain) reject("team_missing");
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(
      domain,
    )
  )
    reject("team_format");
  if (!aud) reject("audience_missing");
  if (!jwt) reject("assertion_missing");
  if (jwt.length > 16384) reject("assertion_format");
  const issuer = "https://" + domain;
  const parts = jwt.split(".");
  if (parts.length !== 3) reject("assertion_format");
  const [h, c, s] = parts;
  const header = section(h, "jwt_header");
  if (
    header.alg !== "RS256" ||
    typeof header.kid !== "string" ||
    !header.kid ||
    header.crit !== undefined
  )
    reject("jwt_header");
  const key = (await jwks(issuer).catch(() => reject("keys_unavailable"))).find(
    (k) =>
      k.kid === header.kid &&
      k.kty === "RSA" &&
      (!k.alg || k.alg === "RS256") &&
      (!k.use || k.use === "sig"),
  );
  if (!key) reject("key_unknown");
  const publicKey = await crypto.subtle
    .importKey("jwk", key, algorithm, false, ["verify"])
    .catch(() => reject("key_import"));
  if (
    !(await crypto.subtle.verify(
      algorithm,
      publicKey,
      base64url(s),
      new TextEncoder().encode(h + "." + c),
    ))
  )
    reject("signature");
  const claims = section(c, "claims_format");
  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== issuer) reject("issuer");
  if (claims.type !== "app") reject("token_type");
  if (!Array.isArray(claims.aud) || !claims.aud.includes(aud))
    reject("audience");
  if (
    !Number.isSafeInteger(claims.exp) ||
    claims.exp <= now ||
    !Number.isSafeInteger(claims.iat) ||
    claims.iat > now + 30 ||
    claims.iat >= claims.exp ||
    (claims.nbf !== undefined &&
      (!Number.isSafeInteger(claims.nbf) || claims.nbf > now))
  )
    reject("lifetime");
  if (
    typeof claims.sub !== "string" ||
    !claims.sub ||
    typeof claims.email !== "string" ||
    claims.email.length > 254 ||
    !/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(claims.email)
  )
    reject("identity");
  return claims.email.toLowerCase() as string;
}
export async function accessGate(
  req: Request,
  env: Environment,
  onDenied?: (code: Denial) => void,
) {
  try {
    if (!env.APP_URL) reject("origin_missing");
    if (!URL.canParse(env.APP_URL)) reject("origin_invalid");
    const origin = new URL(env.APP_URL);
    if (origin.origin !== env.APP_URL) reject("origin_invalid");
    const url = new URL(req.url);
    const host = req.headers.get("host")?.toLowerCase();
    if (!host) reject("host_missing");
    const local =
      origin.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(origin.hostname);
    if (local) {
      const allowed = ["localhost", "127.0.0.1"].map(
        (h) => h + (origin.port ? ":" + origin.port : ""),
      );
      if (!allowed.includes(host) || url.protocol !== "http:")
        reject("host_mismatch");
      return { cloud: false, email: "" };
    }
    if (origin.protocol !== "https:") reject("origin_invalid");
    if (host !== origin.host) reject("host_mismatch");
    if (env.SHIPFLOW_DEMO === "true") reject("demo_enabled");
    // The origin listener is private. TLS termination at Cloudflare Tunnel is
    // allowed only with its original HTTPS scheme forwarded by the trusted edge.
    const forwarded = req.headers.get("x-forwarded-proto");
    if ((forwarded ?? url.protocol.slice(0, -1)) !== "https") reject("scheme");
    if (req.method === "POST" && url.pathname === "/api/webhooks")
      return { cloud: true, email: "" };
    const email = await verify(
      req.headers.get("cf-access-jwt-assertion") || "",
      env.CF_ACCESS_TEAM_DOMAIN || "",
      env.CF_ACCESS_AUD || "",
    );
    return { cloud: true, email };
  } catch (error) {
    onDenied?.(error instanceof AccessFailure ? error.code : "unexpected");
    return null;
  }
}
