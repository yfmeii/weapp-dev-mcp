import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, constants } from "node:fs/promises";
import net from "node:net";
import path from "node:path";

import { ConfigError, type WeappConnectionConfig } from "./config.js";

const defaultCliPaths: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "/Applications/wechatwebdevtools.app/Contents/MacOS/cli",
  win32: "C:\\Program Files (x86)\\Tencent\\微信web开发者工具\\cli.bat",
};

export function devToolsCommand(
  config: WeappConnectionConfig,
  port: number,
  platform: NodeJS.Platform = process.platform
) {
  const cliPath = config.cliPath ?? defaultCliPaths[platform];
  if (!cliPath) throw new ConfigError("Set WECHAT_DEVTOOLS_CLI_PATH to the DevTools CLI path.");
  if (!config.projectPath) throw new ConfigError("A project path is required to launch DevTools.");

  const windows = platform === "win32";
  const paths = windows ? path.win32 : path.posix;
  const projectPath = paths.resolve(config.projectPath);
  const args = ["auto", "--project", projectPath, "--auto-port", String(port)];
  if (config.account) args.push("--auto-account", config.account);
  if (config.ticket) args.push("--ticket", config.ticket);
  if (config.trustProject) args.push("--trust-project");
  if (config.args) {
    if (config.mode === "launch") args.unshift(...config.args);
    else args.push(...config.args);
  }

  if (windows) {
    // The default CLI lives under Program Files (x86). Only its quoted path allows parentheses.
    if (/[\x00-\x1f"&|<>^%!]/.test(cliPath) ||
        args.some((arg) => /[\x00-\x1f"&|<>^%!()]/.test(arg))) {
      throw new ConfigError("Remove Windows command characters from the project path or DevTools settings.");
    }
    if (/\.(bat|cmd)$/i.test(cliPath)) {
      const command = path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe");
      // cmd /s removes the outer pair. Keep each argument quoted for the batch file.
      const line = [cliPath, ...args].map((arg) => '"' + arg + '"').join(" ");
      return { cliPath, command, args: ["/d", "/v:off", "/s", "/c", '"' + line + '"'], windowsVerbatimArguments: true };
    }
  }
  return { cliPath, command: cliPath, args, windowsVerbatimArguments: false };
}

export async function launchDevTools(config: WeappConnectionConfig, port: number): Promise<void> {
  const { cliPath, command, args, windowsVerbatimArguments } = devToolsCommand(config, port);
  await access(cliPath, constants.X_OK);
  const child = spawn(command, args, {
    cwd: config.cwd,
    detached: true,
    stdio: "ignore",
    shell: false,
    windowsHide: true,
    windowsVerbatimArguments,
  });
  await once(child, "spawn");
  child.unref();
}

export async function findLaunchPort(requested?: number): Promise<number> {
  const server = net.createServer();
  try {
    server.listen(requested ?? 9420, "127.0.0.1");
    await once(server, "listening");
  } catch (error) {
    if (requested !== undefined || (error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
  }
  const address = server.address();
  server.close();
  if (!address || typeof address === "string") throw new Error("DevTools port unavailable.");
  return address.port;
}
