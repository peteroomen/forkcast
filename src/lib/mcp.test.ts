import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { identity, personalAccess } from "./mcp/auth";
import { createServer } from "./mcp/server";

const user = "11111111-1111-4111-8111-111111111111";

test("only explicitly mapped subjects with a read grant are admitted", () => {
  const mapping = JSON.stringify({ alice: user });
  const scope = "forkcast:read";
  assert.equal(identity({ sub: "bob", scope }, mapping), null);
  assert.equal(identity({ sub: "alice", scope: "other" }, mapping), null);
  assert.equal(identity({ sub: "alice", scope }, mapping)?.user, user);
});

test("read-only clients discover read tools and reject invalid ranges", async () => {
  const [a,b] = InMemoryTransport.createLinkedPair();
  const server = createServer(user, ["forkcast:read"]);
  const client = new Client({ name: "test", version: "1" });
  await server.connect(a);
  await client.connect(b);
  try {
    const { tools } = await client.listTools();
    assert.ok(tools.some(t => t.name === "get_plan"));
    assert.ok(tools.every(t => t.annotations?.readOnlyHint));
    assert.ok(!tools.some(t => t.name === "preview_meal" || t.name === "preview_stock" || t.name === "preview_receipt"));
    assert.ok(tools.some(t => t.name === "get_stock"));
    assert.ok(tools.some(t => t.name === "get_receipts"));
    assert.equal((await client.callTool({ name: "get_plan", arguments: { days: 100 } })).isError, true);
  } finally {
    await client.close();
    await server.close();
  }
});

test("write access requires a separate grant and explicit confirmation", async () => {
  const [a,b] = InMemoryTransport.createLinkedPair();
  const server = createServer(user, ["forkcast:read", "forkcast:write"]);
  const client = new Client({ name: "test", version: "1" });
  await server.connect(a);
  await client.connect(b);
  try {
    const { tools } = await client.listTools();
    assert.ok(tools.some(t => t.name === "preview_feedback"));
    assert.ok(tools.some(t => t.name === "preview_meal"));
    assert.ok(tools.some(t => t.name === "preview_stock"));
    assert.ok(tools.some(t => t.name === "preview_receipt"));
    const unsafe = await client.callTool({ name: "preview_meal", arguments: { name: "Pie", source_url: "javascript:alert(1)" } });
    assert.equal(unsafe.isError, true);
    assert.match(JSON.stringify(unsafe.content), /source_url/);
    assert.deepEqual(tools.filter(t => !t.annotations?.readOnlyHint).map(t => t.name), ["apply_preview"]);
    const result = await client.callTool({ name: "apply_preview", arguments: { preview_id: user } });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /confirmed/);
  } finally {
    await client.close();
    await server.close();
  }
});

test("personal credentials require a matching digest and a read grant", () => {
  const digest = createHash("sha256").update("fkc_example").digest("hex");
  const config = JSON.stringify({ [digest]: { user, grants: ["forkcast:read"] } });
  assert.equal(personalAccess("fkc_example", config)?.user, user);
  assert.equal(personalAccess("fkc_wrong", config), null);
  assert.equal(personalAccess("fkc_example", config.replace("read", "write")), null);
});
