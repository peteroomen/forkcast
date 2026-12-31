# Connecting Forkcast

The remote endpoint is disabled until configured. Use a dedicated OAuth resource at an existing authorization server supporting PKCE, discovery and JWT access tokens (RS256 or ES256). Register Claude and ChatGPT separately with their published redirect URIs or enable automatic registration. Configure the provider to issue the resource URL as the audience, including when the client omits a resource indicator. Grant only approved users the space-delimited `forkcast:read` scope.

Set server-only variables on the intended deployment.

- `MCP_ORIGIN` is the canonical HTTPS origin with no trailing slash. The resource and connector URL is this origin plus `/api/mcp`.
- `MCP_ISSUER` is the exact HTTPS issuer including any trailing slash. Set `MCP_JWKS_URL` to its published HTTPS signing key set.
- `MCP_USERS` is a JSON object mapping verified issuer subject strings to existing Supabase user UUIDs. Remove a mapping to revoke access. Each login must belong to exactly one household.
- `MCP_DATABASE_URL` is a TLS Postgres connection string for a dedicated login with NOINHERIT, NOBYPASSRLS and membership in authenticated only. Use the Supabase pooler with a trusted TLS certificate. Keep this credential private. It can assume authenticated identities. Never use the postgres owner or service role.

The connector receives no Supabase token. Each tool sets the authenticated role and mapped subject locally within a transaction so the same household RLS policies apply. No browser cookie is used.

Check an unauthenticated POST returns 401 with a resource metadata challenge. Open the advertised metadata URL and verify the issuer. Add the resource in [Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) and [ChatGPT web](https://developers.openai.com/api/docs/guides/custom-mcp-server). Sign in and ask for this week's plan and a search for mince. Compare against the UI. Test an unmapped account gets no access.

For the Supabase pooler, set `MCP_DATABASE_CA` to the project's trusted root CA from Database settings (PEM with real newlines or literal backslash-n). Keep hostname and certificate verification enabled. Use the hostname in the connection URL without SSL query parameters.

### Personal clients

As an alternative to OAuth for Claude Code and Codex, set the same origin and database variables plus `MCP_PERSONAL_ACCESS` on production only. For each client generate a distinct random 32-byte token prefixed with `fkc_`. Store the full bearer token only in that client's private configuration. Set the server variable to a JSON object keyed by the lowercase SHA-256 hex digest of each complete token, with values shaped like `{"user":"<Supabase user UUID>","grants":["forkcast:read"]}`. Remove a digest and redeploy to revoke that client. These tokens do not expire automatically.
## Freezer-first preview

Ask for a plan using two 500 g packs of mince and an unknown amount of peas. Supply the exact plan start, dates to fill, any deliberate edits, and stock for this conversation only. Mark quick nights busy. The search keeps four partial plans per step and returns up to two alternatives. It counts distinct required purchases over both shops, excluding automatic regulars and optional ingredients. Check uncertain quantities and missing recipes before relying on the estimate. No inventory or shopping list is saved.
