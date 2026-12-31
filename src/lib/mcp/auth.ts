import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { z } from "zod";

export const scopes = ["forkcast:read", "forkcast:write"];
export const metadataPath = "/.well-known/oauth-protected-resource/api/mcp";

export function metadata() {
  const origin = process.env.MCP_ORIGIN;
  const issuer = process.env.MCP_ISSUER;
  if (!origin || !issuer || !origin.startsWith("https://") || !issuer.startsWith("https://")) return null;
  return { resource: origin + "/api/mcp", authorization_servers: [issuer], scopes_supported: scopes };
}

export function identity(payload: JWTPayload, mapping: string) {
  const users = z.record(z.string().uuid()).parse(JSON.parse(mapping));
  const grants = typeof payload.scope === "string" ? payload.scope.split(" ") : [];
  if (!payload.sub || !Object.hasOwn(users, payload.sub) || !grants.includes("forkcast:read")) return null;
  return { user: users[payload.sub], grants };
}

const credentials = z.record(z.string().regex(/^[a-f0-9]{64}$/), z.object({
  user: z.string().uuid(), grants: z.array(z.enum(["forkcast:read", "forkcast:write"])),
}));

export function personalAccess(token: string, config: string) {
  const digest = createHash("sha256").update(token).digest("hex");
  const actor = credentials.parse(JSON.parse(config))[digest];
  return actor?.grants.includes("forkcast:read") ? actor : null;
}

let keys: ReturnType<typeof createRemoteJWKSet> | undefined;

export async function authenticate(request: Request) {
  const config = metadata();
  const jwt = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (jwt?.startsWith("fkc_")) return personalAccess(jwt, process.env.MCP_PERSONAL_ACCESS ?? "{}");
  if (!config || !jwt || !process.env.MCP_JWKS_URL?.startsWith("https://")) return null;
  keys ??= createRemoteJWKSet(new URL(process.env.MCP_JWKS_URL));
  const { payload } = await jwtVerify(jwt, keys, {
    algorithms: ["RS256", "ES256"], issuer: config.authorization_servers[0],
    audience: config.resource, requiredClaims: ["sub", "exp"],
  });
  return identity(payload, process.env.MCP_USERS ?? "{}");
}
