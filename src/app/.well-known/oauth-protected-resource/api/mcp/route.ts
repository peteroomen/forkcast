import { metadata } from "@/lib/mcp/auth";

export function GET() {
  const config = metadata();
  return config ? Response.json(config) : new Response(null, { status: 404 });
}
