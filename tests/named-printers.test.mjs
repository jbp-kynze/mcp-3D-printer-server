import assert from "node:assert/strict";
import { test } from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { loadPrinterRegistry, resolvePrinter } from "../dist/printers/printer-registry.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const SECRET = "SECRET-TOKEN-1";
const printers = JSON.stringify([
  { name: "alpha", host: "192.0.2.1", serial: "SER-A", token: SECRET },
  { name: "beta", host: "192.0.2.2", serial: "SER-B", token: "SECRET-TOKEN-2" },
]);

test("the registry reads the list and picks by name", () => {
  const registry = loadPrinterRegistry(printers);
  assert.deepEqual([...registry.keys()], ["alpha", "beta"]);
  assert.equal(resolvePrinter(registry, "beta").host, "192.0.2.2");
  assert.equal(resolvePrinter(registry, "beta").type, "bambu");
});

test("several printers need a name, a single one is the default", () => {
  assert.throws(() => resolvePrinter(loadPrinterRegistry(printers), undefined), /Name the printer.*alpha, beta/);
  assert.throws(() => resolvePrinter(loadPrinterRegistry(printers), "gamma"), /Unknown printer "gamma"/);
  const one = loadPrinterRegistry(JSON.stringify([{ name: "solo", host: "h", serial: "s", token: "t" }]));
  assert.equal(resolvePrinter(one, undefined).name, "solo");
});

test("no registry means no named printers", () => {
  const empty = loadPrinterRegistry(undefined);
  assert.equal(resolvePrinter(empty, undefined), undefined);
  assert.throws(() => resolvePrinter(empty, "alpha"), /No named printers/);
});

test("a bad list is refused without quoting it", () => {
  assert.throws(() => loadPrinterRegistry(`{"token":"${SECRET}"`), (e) => !e.message.includes(SECRET) && /not valid JSON/.test(e.message));
  assert.throws(() => loadPrinterRegistry("{}"), /array/);
  assert.throws(() => loadPrinterRegistry(JSON.stringify([{ name: "a", host: "h", serial: "s" }])), /has no token/);
  assert.throws(() => loadPrinterRegistry(JSON.stringify([
    { name: "a", host: "h", serial: "s", token: "t" }, { name: "a", host: "h", serial: "s", token: "t" }])), /twice/);
});

async function connect(env) {
  const client = new Client({ name: "named-printers-test", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [path.join(root, "dist/index.js")], cwd: root,
    env: { ...process.env, MCP_TRANSPORT: "stdio", ...env }, stderr: "pipe",
  }));
  return client;
}

test("the server offers the printer argument and refuses an unnamed or unknown printer", async (t) => {
  const client = await connect({ PRINTERS_JSON: printers });
  t.after(() => client.close());
  const { tools } = await client.listTools();
  const status = tools.find((tool) => tool.name === "get_printer_status");
  assert.deepEqual(status.inputSchema.properties.printer.enum, ["alpha", "beta"]);
  for (const args of [{}, { printer: "gamma" }, { printer: "alpha", host: "192.0.2.9" }]) {
    await assert.rejects(client.callTool({ name: "get_printer_status", arguments: args }), (e) => !e.message.includes(SECRET));
  }
});

test("without PRINTERS_JSON the tools are unchanged", async (t) => {
  const client = await connect({ PRINTERS_JSON: "" });
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.equal(tools.find((tool) => tool.name === "get_printer_status").inputSchema.properties.printer, undefined);
});

test("only the tools with an address take the printer argument, and only they need it", async (t) => {
  const plain = await connect({ PRINTERS_JSON: "" });
  t.after(() => plain.close());
  const withHost = (await plain.listTools()).tools.filter((tool) => "host" in tool.inputSchema.properties).map((tool) => tool.name).sort();
  assert.ok(withHost.includes("get_printer_status") && !withHost.includes("list_templates"));

  const client = await connect({ PRINTERS_JSON: printers });
  t.after(() => client.close());
  const named = (await client.listTools()).tools.filter((tool) => "printer" in tool.inputSchema.properties).map((tool) => tool.name).sort();
  assert.deepEqual(named, withHost);

  // With two printers a tool without an address works with no printer named.
  const result = await client.callTool({ name: "list_templates", arguments: {} });
  assert.notEqual(result.isError, true);
  // A tool with an address still needs one.
  await assert.rejects(client.callTool({ name: "get_printer_status", arguments: {} }), /Name the printer/);
});

test("a named printer refuses every address and credential argument", async (t) => {
  const client = await connect({ PRINTERS_JSON: printers });
  t.after(() => client.close());
  for (const extra of [{ host: "192.0.2.9" }, { port: "80" }, { type: "octoprint" }, { api_key: "k" }, { bambu_serial: "s" }, { bambu_token: "t" }]) {
    await assert.rejects(
      client.callTool({ name: "get_printer_status", arguments: { printer: "alpha", ...extra } }),
      /not both/, JSON.stringify(Object.keys(extra))
    );
  }
});

test("with an allowlist the listed tools keep the printer enum and an unlisted tool is refused first", async (t) => {
  const client = await connect({ PRINTERS_JSON: printers, MCP_TOOL_ALLOWLIST: "get_printer_status,list_templates" });
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ["get_printer_status", "list_templates"]);
  const status = tools.find((tool) => tool.name === "get_printer_status");
  assert.deepEqual(status.inputSchema.properties.printer.enum, ["alpha", "beta"]);
  // start_print needs a printer, and names none here: the allowlist refuses it before the printer check.
  await assert.rejects(
    client.callTool({ name: "start_print", arguments: { filename: "x.3mf" } }),
    (e) => e.code === -32601 && /Tool not allowed by MCP_TOOL_ALLOWLIST: start_print/.test(e.message) && !/Name the printer/.test(e.message)
  );
  // An allowed tool that needs a printer still asks for one.
  await assert.rejects(client.callTool({ name: "get_printer_status", arguments: {} }), /Name the printer/);
});
