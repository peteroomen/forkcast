import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticate, metadata, metadataPath, scopes } from "@/lib/mcp/auth";
import { createServer } from "@/lib/mcp/server";

export async function POST(request: Request) {
  const oauth = metadata();
  if (!oauth && !(process.env.MCP_ORIGIN?.startsWith("https://") && process.env.MCP_PERSONAL_ACCESS)) return new Response(null, { status: 404 });
  const origin = request.headers.get("origin");
  if (origin && origin !== process.env.MCP_ORIGIN) return new Response(null, { status: 403 });
  const actor = await authenticate(request).catch(() => null);
  if (!actor) return new Response(null, { status: 401, headers: {
    "WWW-Authenticate": oauth ? `Bearer resource_metadata="${process.env.MCP_ORIGIN}${metadataPath}", scope="${scopes.join(" ")}"` : 'Bearer realm="Forkcast"',
  } });
  const server = createServer(actor.user, actor.grants);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
