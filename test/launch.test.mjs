import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import automator from "miniprogram-automator";

import { ConfigError } from "../dist/config.js";
import { devToolsCommand, findLaunchPort } from "../dist/launch.js";
import { WeappAutomatorManager } from "../dist/weappClient.js";

const log = { debug() {}, info() {}, warn() {}, error() {} };
const windowsProject = "D:\\小程序\\My Project";

test("Windows launch and auto-launch quote the CLI and project separately", () => {
  for (const mode of ["launch", "connect"]) {
    const spec = devToolsCommand({ mode, projectPath: windowsProject }, 9510, "win32");
    assert.equal(path.win32.basename(spec.command), "cmd.exe");
    assert.equal(spec.windowsVerbatimArguments, true);
    assert.deepEqual(spec.args.slice(0, 4), ["/d", "/v:off", "/s", "/c"]);
    assert.equal(spec.args.at(-1),
      '""C:\\Program Files (x86)\\Tencent\\微信web开发者工具\\cli.bat" "auto" "--project" "D:\\小程序\\My Project" "--auto-port" "9510""');
  }
});

test("Windows checks every argument before launching either mode", () => {
  for (const mode of ["launch", "connect"]) {
    const config = { mode, projectPath: windowsProject };
    for (const char of '&|<>^%!"()\r\n\x00') {
      for (const key of ["projectPath", "account", "ticket", "args"]) {
        const value = "sample" + char + "value";
        const invalid = { ...config, [key]: key === "args" ? [value] : value };
        assert.throws(() => devToolsCommand(invalid, 9420, "win32"), ConfigError, key);
      }
    }
    assert.throws(() => devToolsCommand({ ...config, cliPath: "D:\\A&B\\cli.bat" }, 9420, "win32"), ConfigError);
  }
});

test("native executables receive separate arguments", () => {
  const projectPath = "/projects/Design & QA";
  const spec = devToolsCommand({ mode: "connect", projectPath, args: ["--example"], trustProject: true }, 9510, "darwin");
  assert.equal(spec.command, "/Applications/wechatwebdevtools.app/Contents/MacOS/cli");
  assert.deepEqual(spec.args, ["auto", "--project", projectPath, "--auto-port", "9510", "--trust-project", "--example"]);
  const native = devToolsCommand({ mode: "launch", cliPath: "D:\\cli.exe", projectPath: windowsProject }, 9420, "win32");
  assert.equal(native.command, "D:\\cli.exe");
  assert.equal(native.windowsVerbatimArguments, false);
  assert.equal(native.args[2], windowsProject);
});

test("explicit ports must be free before Windows launch", async (t) => {
  const server = net.createServer();
  t.after(() => server.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  await assert.rejects(findLaunchPort(server.address().port), { code: "EADDRINUSE" });
  assert.ok(await findLaunchPort() > 0);
});

test("POSIX launch passes operator settings to the SDK and keeps CLI output private",
  { skip: process.platform === "win32" }, async (t) => {
    const env = process.env;
    t.after(() => { process.env = env; });
    process.env = {
      WECHAT_DEVTOOLS_CLI_PATH: "/devtools/cli",
      WEAPP_DEVTOOLS_CWD: "/workspace",
      WEAPP_DEVTOOLS_ARGS: "--example value",
      WEAPP_DEVTOOLS_TICKET: "sample-ticket",
    };
    const launch = t.mock.method(automator, "launch", async () => {
      throw new Error("DevTools unavailable\ncli output:\nsample-ticket");
    });
    const manager = new WeappAutomatorManager();
    const options = { overrides: { projectPath: "relative-project" } };
    await assert.rejects(manager.withMiniProgram(log, options, async () => {}), (error) => {
      assert.match(error.message, /DevTools unavailable/);
      assert.doesNotMatch(error.message, /sample-ticket/);
      return true;
    });
    const [config] = launch.mock.calls[0].arguments;
    assert.equal(config.projectPath, path.resolve("relative-project"));
    assert.equal(config.cliPath, "/devtools/cli");
    assert.equal(config.cwd, "/workspace");
    assert.deepEqual(config.args, ["--example", "value"]);
    assert.equal(config.ticket, "sample-ticket");
  });

test("connect waits for the SDK to disconnect before closing the session", async (t) => {
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { WEAPP_WS_ENDPOINT: "ws://localhost:9420", WEAPP_AUTOLAUNCH: "false" };
  const session = new EventEmitter();
  let disconnected = false;
  session.disconnect = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    disconnected = true;
  };
  t.mock.method(automator, "connect", async () => session);
  const manager = new WeappAutomatorManager();
  await manager.withMiniProgram(log, { overrides: { autoClose: true } }, async (program) => {
    assert.equal(program, session);
  });
  assert.equal(disconnected, true);
});
