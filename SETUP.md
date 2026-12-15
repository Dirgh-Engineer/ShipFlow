> **Password-only release:** Follow [the current rollout plan](PASSWORD-ROLLOUT.md). Earlier Access, MFA, invitation, deployment and SQL directions below describe the previous release.

# Local setup for the existing workspace

1. Use the approved development project only. Keep APP_URL at http://localhost:3000 with no trailing slash. Leave SHIPFLOW_DEMO and SHIPFLOW_RETENTION_ENABLED false. Preserve the existing TOKEN_KEY. Never regenerate it over existing encrypted data.
2. In .env.local keep SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY server-side. Use the existing supported legacy service-role alternative only when needed. Set SHIPFLOW_ORG_ID to the approved workspace UUID. Check the Owner record and configure Supabase Auth following [administrator setup](ADMIN-GUIDE.md). No open signup. Do not use a shared staff account.
3. Keep the existing Shopify client ID and secret server-side. Use SHOPIFY_SCOPES=read_orders and SHOPIFY_ALLOWED_SHOPS=shipflow-test-score.myshopify.com for local development. Do not add production domains. Local browser login and synthetic tests do not require an inbound tunnel. A loopback server cannot receive Shopify webhook deliveries. Do not expose the development server.
4. Follow [README](README.md) to start. If an old session is rejected, sign in again with the existing verified Owner and complete TOTP. Use recovery for a weak password. Keep authenticator QR images and codes private. No credentials go into chat.
5. Resolve [backup](BACKUP-RECOVERY.md) before applying SQL. See [database instructions](SUPABASE-OPERATIONS.md) and [deployment](DEPLOYMENT.md) for the separate HTTPS requirements.
