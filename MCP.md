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

Ask for a plan using two 500 g packs of mince and an unknown amount of peas. Supply the exact plan start, dates to fill, any deliberate edits, and stock for this conversation only. Mark quick nights busy. The search keeps four partial plans per step and returns up to two alternatives. It counts distinct required purchases over both shops, excluding automatic regulars and optional ingredients. Check uncertain quantities and missing recipes before relying on the estimate. Nothing is saved from that preview.

## Saving plans, meals and dinner feedback

Apply `0017_mcp_previews.sql` before enabling writes. Keep `forkcast_private` out of Supabase's exposed API schemas. Add the optional `forkcast:write` grant alongside `forkcast:read` for approved users, then reconnect and refresh tools. Keep client confirmation enabled for `apply_preview`. The tool requires a confirmation flag supplied by the assistant. The client controls human approval.

- “Fill Monday and Tuesday, leave Friday alone.” Review the proposed slots and shopping estimate. “Save option two.” The selected preview creates a draft or updates only the changed nights. Check the plan link. Refresh open tabs to see changes.
- “Last night's pie was a hit with Alex, neutral for Sam. Make it again, with more herbs.” Check the logged meal, people, existing note and proposed changes before confirming. A different meal already logged for that date must be corrected in the app. Unmentioned ratings survive.
- “We’ve got 1.4 kg of mince and two tins of tomatoes.” Check the parsed amounts before confirming. Plans then use saved stock unless the request gives its own. Logging a dinner takes its measured ingredients out once.
- “Save last night’s Cajun sausage rice.” Check the name, servings and parsed ingredients before confirming. This adds a new meal only. A name already in the library is refused; edit that meal in the app.
- “Here’s the receipt from today.” With Tide’s connector also on, Claude reads the photo and saves the receipt there, then previews putting it away here: what goes into the house, what comes off the shopping list and what meals still need. A receipt scanned in either app can be put away the same way. It is only ever put away once.
- Each preview belongs to one user and household. Its ID expires after 15 minutes and doubles as the retry key. Expired rows are removed on that user's next preview. Rows contain plan, meal, stock, receipt or feedback data and the saved result. Food listed only for one plan preview stays out of the database.

Run `node --import tsx --test test/mcp.integration.ts` only against a disposable migrated database via PGHOST, PGPORT, PGUSER and PGDATABASE. The test needs owner permissions for fixtures and a temporary constraint. It rolls back its transaction.
