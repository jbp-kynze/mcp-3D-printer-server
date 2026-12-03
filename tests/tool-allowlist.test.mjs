import assert from "node:assert/strict";
import { test } from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = fileURLToPath(new URL("../", import.meta.url));

async function connect(env) {
  const client = new Client({ name: "tool-allowlist-test", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [path.join(root, "dist/index.js")], cwd: root,
    env: { ...process.env, MCP_TRANSPORT: "stdio", ...env }, stderr: "pipe",
  }));
  return client;
}

test("MCP_TOOL_ALLOWLIST lists only the named tools and refuses the others", async (t) => {
  const client = await connect({ MCP_TOOL_ALLOWLIST: "get_printer_status, list_printer_files" });
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ["get_printer_status", "list_printer_files"]);
  await assert.rejects(
    client.callTool({ name: "cancel_print", arguments: {} }),
    /Tool not allowed by MCP_TOOL_ALLOWLIST: cancel_print/
  );
});

test("without MCP_TOOL_ALLOWLIST every tool is listed", async (t) => {
  const client = await connect({ MCP_TOOL_ALLOWLIST: "" });
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.ok(tools.length > 2);
  assert.ok(tools.some((tool) => tool.name === "cancel_print"));
});
