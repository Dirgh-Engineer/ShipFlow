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
function base64url(value: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(value)) throw Error();
  const decoded = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(decoded, (c) => c.charCodeAt(0));
}
function section(value: string) {
  const data = JSON.parse(decoder.decode(base64url(value)));
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
  return data;
}
async function download(issuer: string): Promise<KeySet> {
  const r = await fetch(issuer + "/cdn-cgi/access/certs", {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw Error();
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
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(
      domain,
    ) ||
    !aud ||
    jwt.length > 16384
  )
    throw Error();
  const issuer = "https://" + domain;
  const parts = jwt.split(".");
  if (parts.length !== 3) throw Error();
  const [h, c, s] = parts;
  const header = section(h);
  if (
    header.alg !== "RS256" ||
    typeof header.kid !== "string" ||
    !header.kid ||
    header.crit !== undefined
  )
    throw Error();
  const key = (await jwks(issuer)).find(
    (k) =>
      k.kid === header.kid &&
      k.kty === "RSA" &&
      (!k.alg || k.alg === "RS256") &&
      (!k.use || k.use === "sig"),
  );
  if (!key) throw Error();
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    key,
    algorithm,
    false,
    ["verify"],
  );
  if (
    !(await crypto.subtle.verify(
      algorithm,
      publicKey,
      base64url(s),
      new TextEncoder().encode(h + "." + c),
    ))
  )
    throw Error();
  const claims = section(c);
  const now = Math.floor(Date.now() / 1000);
  if (
    claims.iss !== issuer ||
    claims.type !== "app" ||
    !Array.isArray(claims.aud) ||
    !claims.aud.includes(aud) ||
    !Number.isSafeInteger(claims.exp) ||
    claims.exp <= now ||
    !Number.isSafeInteger(claims.iat) ||
    claims.iat > now + 30 ||
    claims.iat >= claims.exp ||
    (claims.nbf !== undefined &&
      (!Number.isSafeInteger(claims.nbf) || claims.nbf > now)) ||
    typeof claims.sub !== "string" ||
    !claims.sub ||
    typeof claims.email !== "string" ||
    claims.email.length > 254 ||
    !/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(claims.email)
  )
    throw Error();
  return claims.email.toLowerCase() as string;
}
export async function accessGate(req: Request, env: Environment) {
  try {
    const origin = new URL(env.APP_URL || "");
    if (origin.origin !== env.APP_URL) return null;
    const url = new URL(req.url);
    const host = req.headers.get("host")?.toLowerCase();
    if (!host) return null;
    const local =
      origin.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(origin.hostname);
    if (local) {
      const allowed = ["localhost", "127.0.0.1"].map(
        (h) => h + (origin.port ? ":" + origin.port : ""),
      );
      if (!allowed.includes(host) || url.protocol !== "http:") return null;
      return { cloud: false, email: "" };
    }
    if (
      origin.protocol !== "https:" ||
      host !== origin.host ||
      env.SHIPFLOW_DEMO === "true"
    )
      return null;
    // The origin listener is private. TLS termination at Cloudflare Tunnel is
    // allowed only with its original HTTPS scheme forwarded by the trusted edge.
    const forwarded = req.headers.get("x-forwarded-proto");
    if ((forwarded ?? url.protocol.slice(0, -1)) !== "https") return null;
    if (req.method === "POST" && url.pathname === "/api/webhooks")
      return { cloud: true, email: "" };
    const email = await verify(
      req.headers.get("cf-access-jwt-assertion") || "",
      env.CF_ACCESS_TEAM_DOMAIN || "",
      env.CF_ACCESS_AUD || "",
    );
    return { cloud: true, email };
  } catch {
    return null;
  }
}
