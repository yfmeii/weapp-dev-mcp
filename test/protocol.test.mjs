import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { WebSocketServer } from "ws";
import manifest from "../package.json" with { type: "json" };

const server = process.env.WEAPP_TEST_SERVER ?? fileURLToPath(new URL("../dist/index.js", import.meta.url));
const serverSettings = {
  cliPath: "/devtools/cli",
  args: ["--example"],
  cwd: "/workspace",
  autoLaunch: false,
  trustProject: false,
  account: "example",
  ticket: "example",
};

test("MCP over stdio", { timeout: 15000 }, async (t) => {
  const client = new Client({ name: "weapp-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server] }));

  await t.test("the server reports the package version", () => {
    const info = client.getServerVersion();
    assert.equal(info.name, "weapp-dev-mcp");
    assert.equal(info.version, manifest.version);
  });

  await t.test("all tools advertise their public input schema", async () => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 30);
    assert.equal(new Set(tools.map(({ name }) => name)).size, tools.length);
    for (const { name, inputSchema } of tools) {
      assert.equal(inputSchema.type, "object", name);
      const { connection } = inputSchema.properties;
      if (name === "mp_listProjects" || name === "mp_setDefaultProject") {
        assert.equal(connection, undefined, name);
        continue;
      }
      assert.equal(connection.type, "object", name);
      assert.equal(connection.additionalProperties, false, name);
      assert.equal(connection.properties.projectPath.type, "string", name);
      for (const key of Object.keys(serverSettings)) {
        assert.equal(key in connection.properties, false, `${name}.connection.${key}`);
      }
    }
  });

  await t.test("each advertised prompt renders a user message", async () => {
    const { prompts } = await client.listPrompts();
    assert.deepEqual(prompts.map(({ name }) => name).sort(), [
      "connect-and-inspect-home",
      "connect-and-screenshot",
      "recover-connection",
    ]);
    for (const { name } of prompts) {
      const { messages } = await client.getPrompt({ name, arguments: {} });
      assert.equal(messages[0].role, "user", name);
      assert.equal(messages[0].content.type, "text", name);
      assert.match(messages[0].content.text, /mp_ensureConnection/, name);
    }
  });

  await t.test("mp_getLogs accepts connection options and rejects server-only settings", async () => {
    const getLogs = (connection) => client.callTool({ name: "mp_getLogs", arguments: { connection } });
    const result = await getLogs({ projectPath: "/project" });
    assert.ok(!result.isError);
    assert.deepEqual(JSON.parse(result.content[0].text), { count: 0, logs: [] });
    for (const [key, value] of Object.entries(serverSettings)) {
      const error = await getLogs({ [key]: value });
      assert.equal(error.isError, true, key);
      assert.ok(error.content[0].text.includes(key), key);
    }
  });
});

test("MCP connects through the installed automator and reuses a DevTools session", { timeout: 15000 }, async (t) => {
  const devTools = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(devTools, "listening");
  const client = new Client({ name: "weapp-test", version: "1.0.0" });
  t.after(async () => {
    await client.close();
    for (const socket of devTools.clients) socket.terminate();
    devTools.close();
  });
  const requests = [];
  devTools.on("connection", (socket) => {
    socket.on("message", (data) => {
      const { id, method, params } = JSON.parse(data.toString());
      requests.push(method);
      const responses = {
        "Tool.getInfo": { SDKVersion: "dev" },
        "App.enableLog": {},
        "App.getCurrentPage": { pageId: 1, path: "pages/index/index", query: {} },
        "App.callWxMethod": { result: params.args },
      };
      assert.ok(Object.hasOwn(responses, method), method);
      socket.send(JSON.stringify({ id, result: responses[method] }));
    });
  });
  const wsEndpoint = "ws://127.0.0.1:" + devTools.address().port;
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [server],
    env: { WEAPP_WS_ENDPOINT: wsEndpoint, WEAPP_AUTOLAUNCH: "false" },
  }));
  const ensure = (connection) => client.callTool({ name: "mp_ensureConnection", arguments: { connection } });
  const rejected = await ensure({ autoLaunch: false });
  assert.equal(rejected.isError, true);
  assert.deepEqual(requests, []);
  const result = await ensure({});
  assert.ok(!result.isError, result.content[0].text);
  const session = JSON.parse(result.content[0].text);
  assert.equal(session.mode, "connect");
  assert.equal(session.wsEndpoint, wsEndpoint);
  assert.equal(session.currentPage.path, "pages/index/index");
  const args = [{ data: [1, null, false, "text"] }];
  const call = await client.callTool({ name: "mp_callWx", arguments: { method: "example", args } });
  assert.ok(!call.isError, call.content[0].text);
  assert.deepEqual(JSON.parse(call.content[0].text).result, args);
  assert.equal(requests.filter((method) => method === "Tool.getInfo").length, 1);
});
