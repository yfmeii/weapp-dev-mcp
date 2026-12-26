import path from "node:path";
import { z } from "zod";

export class ConfigError extends Error {}

const nonempty = z.string().trim().min(1);
const positiveInt = z.coerce.number().int().positive();

export const connectionOverridesSchema = z.strictObject({
  mode: z.enum(["launch", "connect"]).optional(),
  projectPath: nonempty.optional(),
  wsEndpoint: nonempty.optional(),
  timeout: positiveInt.optional(),
  port: positiveInt.max(65535).optional(),
  autoClose: z.boolean().optional(),
  launchTimeout: positiveInt.optional(),
  connectTimeout: positiveInt.optional(),
});

const environmentSchema = connectionOverridesSchema.extend({
  autoClose: z.stringbool().optional(),
  cliPath: nonempty.refine((value) => path.isAbsolute(value), {
    message: "WECHAT_DEVTOOLS_CLI_PATH must be an absolute path.",
  }).optional(),
  args: z.string().trim().optional().transform((value) => value ? value.split(/\s+/) : undefined),
  cwd: nonempty.optional(),
  autoLaunch: z.stringbool().optional(),
  trustProject: z.stringbool().optional(),
  account: nonempty.optional(),
  ticket: nonempty.optional(),
});

export type ConnectionOverrides = z.infer<typeof connectionOverridesSchema>;
export type AutomatorMode = NonNullable<ConnectionOverrides["mode"]>;
export type WeappConnectionConfig = z.infer<typeof environmentSchema> & { mode: AutomatorMode };

export function resolveConfig(
  overrides?: ConnectionOverrides,
  previous?: WeappConnectionConfig
): WeappConnectionConfig {
  const input = connectionOverridesSchema.parse(overrides ?? {});
  const env = environmentSchema.parse({
    mode: process.env.WEAPP_AUTOMATOR_MODE,
    cliPath: process.env.WECHAT_DEVTOOLS_CLI_PATH,
    projectPath: process.env.WEAPP_PROJECT_PATH,
    wsEndpoint: process.env.WEAPP_WS_ENDPOINT,
    timeout: process.env.WEAPP_DEVTOOLS_TIMEOUT,
    port: process.env.WEAPP_DEVTOOLS_PORT,
    account: process.env.WEAPP_AUTO_ACCOUNT,
    ticket: process.env.WEAPP_DEVTOOLS_TICKET,
    trustProject: process.env.WEAPP_TRUST_PROJECT,
    args: process.env.WEAPP_DEVTOOLS_ARGS,
    cwd: process.env.WEAPP_DEVTOOLS_CWD,
    autoClose: process.env.WEAPP_AUTOCLOSE,
    autoLaunch: process.env.WEAPP_AUTOLAUNCH,
    launchTimeout: process.env.WEAPP_LAUNCH_TIMEOUT,
    connectTimeout: process.env.WEAPP_CONNECT_TIMEOUT,
  });

  const wsEndpoint = input.wsEndpoint ?? env.wsEndpoint ?? previous?.wsEndpoint;
  const projectPath = input.projectPath ?? env.projectPath ?? previous?.projectPath;
  const serverMode = env.mode ?? (env.wsEndpoint ? "connect" : undefined);
  const mode = input.mode ?? serverMode ?? previous?.mode ?? (wsEndpoint ? "connect" : "launch");

  if (serverMode === "connect" && mode === "launch") {
    throw new ConfigError("This server is configured for connect mode.");
  }
  if (mode === "connect" && !wsEndpoint) {
    throw new ConfigError("WeChat DevTools websocket endpoint is required. Provide connection.wsEndpoint.");
  }
  if (mode === "launch" && !projectPath) {
    throw new ConfigError("Mini Program project path is required. Provide connection.projectPath.");
  }
  if (env.trustProject && (!env.projectPath || !projectPath ||
      path.resolve(projectPath) !== path.resolve(env.projectPath))) {
    throw new ConfigError("WEAPP_TRUST_PROJECT requires the project configured in WEAPP_PROJECT_PATH.");
  }

  // Only session options can be inherited or supplied by a tool call.
  return {
    ...env,
    mode,
    projectPath,
    wsEndpoint,
    timeout: input.timeout ?? env.timeout ?? previous?.timeout,
    port: input.port ?? env.port ?? previous?.port,
    autoClose: input.autoClose ?? env.autoClose ?? previous?.autoClose,
    launchTimeout: input.launchTimeout ?? env.launchTimeout ?? previous?.launchTimeout,
    connectTimeout: input.connectTimeout ?? env.connectTimeout ?? previous?.connectTimeout,
  };
}

export const globalTimeoutMs = 15000;
