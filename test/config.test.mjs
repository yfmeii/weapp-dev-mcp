import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

import { resolveConfig } from "../dist/config.js";
import { createTools } from "../dist/tools.js";

const tools = createTools({});
const launchSettings = [
  ["cliPath", "/devtools/cli"],
  ["args", "--example"],
  ["args", ["--example"]],
  ["cwd", "/workspace"],
  ["account", "example"],
  ["ticket", "example"],
  ["trustProject", true],
  ["autoLaunch", true],
];

beforeEach((t) => {
  const original = process.env;
  process.env = {};
  t.after(() => {
    process.env = original;
  });
});

test("tool connection schemas omit and reject process settings", () => {
  for (const { name, parameters } of tools) {
    const connection = parameters.shape.connection;
    if (name === "mp_listProjects" || name === "mp_setDefaultProject") {
      assert.equal(connection, undefined, name);
      continue;
    }

    assert.ok(connection, name);
    assert.ok(connection.safeParse({ projectPath: "/project" }).success, name);
    for (const [key, value] of launchSettings) {
      const label = `${name}.connection.${key}`;
      assert.equal(key in connection.unwrap().shape, false, label);
      assert.equal(connection.safeParse({ [key]: value }).success, false, label);
    }
  }
});

test("configuration resolution rejects process overrides in both modes", () => {
  for (const settings of [
    { mode: "launch", projectPath: "/project" },
    { mode: "connect", wsEndpoint: "ws://localhost:9420" },
  ]) {
    assert.equal(resolveConfig(settings).mode, settings.mode);
    for (const [key, value] of launchSettings) {
      assert.throws(() => resolveConfig({ ...settings, [key]: value }), key);
    }
  }
});

test("process settings come only from the environment, even on reconnect", () => {
  process.env.WECHAT_DEVTOOLS_CLI_PATH = " /devtools/cli ";
  process.env.WEAPP_DEVTOOLS_ARGS = "  --example   value  ";
  process.env.WEAPP_DEVTOOLS_CWD = " /workspace ";

  const config = resolveConfig({ projectPath: "/project" });
  assert.equal(config.cliPath, "/devtools/cli");
  assert.deepEqual(config.args, ["--example", "value"]);
  assert.equal(config.cwd, "/workspace");

  delete process.env.WECHAT_DEVTOOLS_CLI_PATH;
  delete process.env.WEAPP_DEVTOOLS_ARGS;
  delete process.env.WEAPP_DEVTOOLS_CWD;
  const next = resolveConfig(undefined, config);
  assert.equal(next.projectPath, "/project");
  assert.equal(next.cliPath, undefined);
  assert.equal(next.args, undefined);
  assert.equal(next.cwd, undefined);
});

test("connection overrides take precedence over environment and session defaults", () => {
  const previous = resolveConfig({ projectPath: "/first", port: 9420, timeout: 5000 });
  process.env.WEAPP_PROJECT_PATH = "/second";
  process.env.WEAPP_DEVTOOLS_PORT = "9421";
  const config = resolveConfig({ projectPath: "/third" }, previous);
  assert.equal(config.projectPath, "/third");
  assert.equal(config.port, 9421);
  assert.equal(config.timeout, 5000);
});

test("environment flags honor explicit true and false values", () => {
  process.env.WEAPP_WS_ENDPOINT = "ws://localhost:9420";
  process.env.WEAPP_PROJECT_PATH = "/project";
  for (const flag of [false, true]) {
    process.env.WEAPP_AUTOLAUNCH = String(flag);
    process.env.WEAPP_AUTOCLOSE = String(flag);
    process.env.WEAPP_TRUST_PROJECT = String(flag);
    const config = resolveConfig();
    assert.equal(config.mode, "connect");
    assert.equal(config.autoLaunch, flag);
    assert.equal(config.autoClose, flag);
    assert.equal(config.trustProject, flag);
  }
});

test("method arguments remain available at the top level", () => {
  for (const name of ["mp_callWx", "page_callMethod", "element_callMethod"]) {
    const { parameters } = tools.find((tool) => tool.name === name);
    const args = [{ value: "sample" }, 42];
    const input = { method: "example", args, connection: { projectPath: "/project" } };
    if (name === "element_callMethod") input.selector = ".sample";
    assert.deepEqual(parameters.parse(input).args, args, name);
  }
});

test("a server configured for connect mode cannot be switched to launch", () => {
  process.env.WEAPP_WS_ENDPOINT = "ws://localhost:9420";
  const launch = { mode: "launch", projectPath: "/project" };
  assert.throws(() => resolveConfig(launch), /connect mode/);
  delete process.env.WEAPP_WS_ENDPOINT;
  process.env.WEAPP_AUTOMATOR_MODE = "connect";
  assert.throws(() => resolveConfig(launch), /connect mode/);
});

test("project trust only applies to the server's chosen project", () => {
  process.env.WEAPP_TRUST_PROJECT = "true";
  assert.throws(() => resolveConfig({ projectPath: "/other" }), /WEAPP_PROJECT_PATH/);
  process.env.WEAPP_PROJECT_PATH = "/project";
  const config = resolveConfig();
  assert.equal(config.trustProject, true);
  assert.throws(() => resolveConfig({ projectPath: "/other" }, config), /WEAPP_PROJECT_PATH/);
  delete process.env.WEAPP_TRUST_PROJECT;
  assert.equal(resolveConfig({ projectPath: "/other" }, config).trustProject, undefined);
});

test("invalid operator settings fail before establishing a session", () => {
  process.env.WEAPP_PROJECT_PATH = "/project";
  process.env.WECHAT_DEVTOOLS_CLI_PATH = "relative/cli";
  assert.throws(() => resolveConfig(), /absolute path/);
  delete process.env.WECHAT_DEVTOOLS_CLI_PATH;
  process.env.WEAPP_AUTOLAUNCH = "invalid";
  assert.throws(() => resolveConfig(), /autoLaunch/);
});

test("element input preserves leading zeros and accepts numbers", () => {
  const { parameters } = tools.find((tool) => tool.name === "element_input");
  for (const value of ["001", "", 42]) {
    assert.equal(parameters.parse({ selector: ".field", value }).value, value);
  }
  assert.equal(parameters.safeParse({ selector: ".field", value: false }).success, false);
});
