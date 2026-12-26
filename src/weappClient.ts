import { UserError, type SerializableValue } from "fastmcp";
import automator from "miniprogram-automator";
import net from "net";
import fs from "fs";
import path from "path";
import os from "os";

import {
  ConfigError,
  resolveConfig,
  type ConnectionOverrides,
  type WeappConnectionConfig,
} from "./config.js";
import { findLaunchPort, launchDevTools } from "./launch.js";

type ToolLogger = {
  debug: (message: string, data?: SerializableValue) => void;
  info: (message: string, data?: SerializableValue) => void;
  warn: (message: string, data?: SerializableValue) => void;
  error: (message: string, data?: SerializableValue) => void;
};

interface UseOptions {
  overrides?: ConnectionOverrides;
  reconnect?: boolean;
}

export interface ConsoleLogEntry {
  type: string;
  message: string;
  timestamp: number;
  data?: SerializableValue;
}

export class WeappAutomatorManager {
  private miniProgram?: MiniProgramInstance;
  private config?: WeappConnectionConfig;
  private consoleLogs: ConsoleLogEntry[] = [];
  private readonly maxLogs = 1000;
  private pendingProjects: { path: string; name: string }[] = [];
  
  private static readonly CONFIG_FILE = path.join(
    process.env.USERPROFILE || process.env.HOME || os.tmpdir(),
    ".weapp-dev-mcp-config.json"
  );

  // 微信开发者工具目录名称（跨平台常量）
  private static readonly WECHAT_DEVTOOLS_DIR = "微信开发者工具";

  /**
   * 设置待选择项目列表（用于交互式选择）
   */
  async setPendingProjects(projects: { path: string; name: string }[]): Promise<void> {
    this.pendingProjects = projects;
    await this.savePendingProjects(projects);
  }

  /**
   * 保存待选择项目到配置文件（持久化，支持跨进程）
   */
  private async savePendingProjects(projects: { path: string; name: string }[]): Promise<void> {
    const configDir = path.dirname(WeappAutomatorManager.CONFIG_FILE);
    await fs.promises.mkdir(configDir, { recursive: true });
    const tmpPath = WeappAutomatorManager.CONFIG_FILE + ".tmp";
    const content = JSON.stringify({ 
      lastProjectPath: this.config?.projectPath || null,
      pendingProjects: projects 
    }, null, 2);
    await fs.promises.writeFile(tmpPath, content, "utf-8");
    await fs.promises.rename(tmpPath, WeappAutomatorManager.CONFIG_FILE);
  }

  /**
   * 从配置文件加载待选择项目
   */
  private async loadPendingProjects(): Promise<{ path: string; name: string }[]> {
    try {
      const exists = await fs.promises.access(WeappAutomatorManager.CONFIG_FILE).then(() => true).catch(() => false);
      if (!exists) {
        return [];
      }
      const content = await fs.promises.readFile(WeappAutomatorManager.CONFIG_FILE, "utf-8");
      const config = JSON.parse(content);
      return config.pendingProjects || [];
    } catch (error) {
      console.warn("[config] Failed to load pending projects:", error);
      return [];
    }
  }

  /**
   * 获取待选择项目列表
   */
  getPendingProjects(): { path: string; name: string }[] {
    return [...this.pendingProjects];
  }

  async consumePendingProject(selection: string): Promise<{ path: string; name: string } | null> {
    // 先从配置文件加载（支持跨进程）
    if (this.pendingProjects.length === 0) {
      this.pendingProjects = await this.loadPendingProjects();
    }
    
    const trimmed = selection.trim();
    
    // 验证编号格式（必须是纯数字）
    const index = parseInt(trimmed, 10) - 1;
    const isValidIndex = /^\d+$/.test(trimmed) && index >= 0 && index < this.pendingProjects.length;
    
    if (isValidIndex) {
      const selected = this.pendingProjects[index];
      this.pendingProjects = [];
      await this.savePendingProjects([]);
      return selected;
    }
    
    // 尝试解析路径（直接匹配）
    const byPath = this.pendingProjects.find(p => p.path === trimmed || p.name === trimmed);
    if (byPath) {
      this.pendingProjects = [];
      await this.savePendingProjects([]);
      return byPath;
    }
    
    // 失败时清空状态，避免误导
    this.pendingProjects = [];
    await this.savePendingProjects([]);
    return null;
  }
  
  /**
   * 获取错误提示信息（用于无效选择时显示）
   */
  async getSelectionHint(): Promise<string> {
    // 先从配置文件加载（支持跨进程）
    if (this.pendingProjects.length === 0) {
      this.pendingProjects = await this.loadPendingProjects();
    }
    if (this.pendingProjects.length === 0) {
      return "没有待选择的项目。请先调用 mp_listProjects 查看可用项目。";
    }
    const options = this.pendingProjects
      .map((p, i) => `  ${i + 1}. ${p.name} (${p.path})`)
      .join("\n");
    return `可用选项：\n${options}\n\n请输入编号（1-${this.pendingProjects.length}）或完整路径`;
  }

  getConsoleLogs(): ConsoleLogEntry[] {
    return [...this.consoleLogs];
  }

  clearConsoleLogs(): void {
    this.consoleLogs = [];
  }
  
  /**
   * 保存项目路径到配置文件
   */
  private async saveProjectPath(projectPath: string): Promise<void> {
    try {
      const configDir = path.dirname(WeappAutomatorManager.CONFIG_FILE);
      await fs.promises.mkdir(configDir, { recursive: true });
      const tmpPath = WeappAutomatorManager.CONFIG_FILE + ".tmp";
      await fs.promises.writeFile(tmpPath, JSON.stringify({ lastProjectPath: projectPath }, null, 2), "utf-8");
      await fs.promises.rename(tmpPath, WeappAutomatorManager.CONFIG_FILE);
    } catch (error) {
      console.warn("[config] Failed to save project path:", error);
    }
  }
  
  private async loadProjectPath(): Promise<string | null> {
    try {
      const exists = await fs.promises.access(WeappAutomatorManager.CONFIG_FILE).then(() => true).catch(() => false);
      if (!exists) {
        return null;
      }
      const content = await fs.promises.readFile(WeappAutomatorManager.CONFIG_FILE, "utf-8");
      const config = JSON.parse(content);
      return config.lastProjectPath || null;
    } catch (error) {
      console.warn("[config] Failed to load project path:", error);
      return null;
    }
  }

  async withMiniProgram<T>(
    log: ToolLogger,
    options: UseOptions,
    handler: (
      miniProgram: MiniProgramInstance,
      config: WeappConnectionConfig
    ) => Promise<T>
  ): Promise<T> {
    const { overrides, reconnect } = options;
    let config: WeappConnectionConfig;
    try {
      config = resolveConfig(overrides, this.config);
    } catch (error) {
      if (error instanceof ConfigError) {
        throw new UserError(this.withRecoveryTag("INVALID_CONNECTION_CONFIG", error.message));
      }
      throw error;
    }

    if (config.autoLaunch && config.mode === "connect" && !config.projectPath) {
      const isPortOpen = await this.isPortInUse(this.getConfiguredPort(config));

      if (!isPortOpen) {
        const defaultProject = await this.getDefaultProject();
        if (defaultProject) {
          log.info(`使用默认项目: ${defaultProject}`);
          config.projectPath = defaultProject;
        } else {
          const projects = await this.listRecentProjects();
          if (projects.length === 1) {
            const [onlyProject] = projects;
            await this.saveProjectPath(onlyProject.path);
            log.info(`使用唯一项目: ${onlyProject.path}`);
            config.projectPath = onlyProject.path;
          } else {
            await this.setPendingProjects(projects);
            const response = this.formatProjectSelectionResponse(projects, defaultProject);
            throw new UserError(this.withRecoveryTag("PROJECT_SELECTION_REQUIRED", response));
          }
        }
      }
    }

    if (reconnect) {
      await this.close(log);
    }

    const isAlive = await this.isConnectionAlive();
    const canReuse =
      this.miniProgram && this.config && isSameConfig(this.config, config) && isAlive;
    if (!canReuse) {
      await this.close(log);
      log.info("Establishing WeChat DevTools automation session", {
        mode: config.mode,
        projectPath: config.projectPath,
        wsEndpoint: config.wsEndpoint,
        port: config.port,
      });
      try {
        if (config.mode === "connect") {
          const port = this.getConfiguredPort(config);
          if (config.autoLaunch && !(await this.isPortInUse(port))) {
            if (!config.projectPath || !(await this.isValidWeappProject(config.projectPath))) {
              throw new ConfigError("Auto-launch requires a Mini Program directory with a valid project.config.json.");
            }
            await launchDevTools(config, port);
            const launchTimeout = config.launchTimeout ?? 45000;
            if (!(await this.waitForPort(port, launchTimeout))) {
              log.warn("DevTools port is not ready. Retrying the connection.");
            }
          }
          this.miniProgram = await this.connectWithPolling(config, config.connectTimeout ?? 45000, log);
        } else {
          this.miniProgram = await this.launch(config, log);
        }
        this.config = config;
        if (!this.miniProgram) {
          throw new Error('MiniProgram not initialized');
        }
        this.attachLogging(this.miniProgram, log);
      } catch (error) {
        this.miniProgram = undefined;
        this.config = undefined;
        if (error instanceof ConfigError) {
          throw new UserError(this.withRecoveryTag("INVALID_CONNECTION_CONFIG", error.message));
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new UserError(
          this.withRecoveryTag(
            config.mode === "connect"
              ? "CONNECT_MODE_FAILED"
              : "LAUNCH_MODE_FAILED",
            `Failed to ${
              config.mode === "connect" ? "connect to" : "launch"
            } WeChat DevTools: ${message}\n\nNext step: retry mp_ensureConnection once with reconnect=true. If auto-launch is enabled and the project is ambiguous, call mp_listProjects or retry mp_ensureConnection with projectSelection.`
          )
        );
      }
    }

    const activeProgram = this.miniProgram!;
    try {
      return await handler(activeProgram, config);
    } finally {
      if (config.autoClose) {
        await this.close(log);
      }
    }
  }

  async withPage<T>(
    log: ToolLogger,
    options: UseOptions,
    handler: (
      page: PageInstance,
      miniProgram: MiniProgramInstance,
      config: WeappConnectionConfig
    ) => Promise<T>
  ): Promise<T> {
    return this.withMiniProgram(log, options, async (miniProgram, config) => {
      const page = await miniProgram.currentPage();
      if (!page) {
        throw new UserError(
          this.withRecoveryTag(
            "NO_ACTIVE_PAGE",
            "Mini Program page stack is empty. Ensure the project window is open, then call mp_ensureConnection again before using page_* or element_* tools."
          )
        );
      }
      return handler(page, miniProgram, config);
    });
  }

  async close(log?: ToolLogger): Promise<void> {
    if (!this.miniProgram) {
      return;
    }

    try {
      if (this.config?.mode === "launch") {
        await this.miniProgram.close();
      } else {
        await this.miniProgram.disconnect();
      }
      log?.debug("Closed WeChat DevTools automation session");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log?.warn("Failed to close WeChat DevTools cleanly", { message });
    } finally {
      this.miniProgram.removeAllListeners();
      this.miniProgram = undefined;
      this.config = undefined;
    }
  }

  /**
   * 轮询等待端口开放，端口一旦就绪立即返回，无需等满超时
   */
  private async waitForPort(
    port: number,
    timeoutMs: number,
    intervalMs: number = 500
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.isPortInUse(port)) {
        return true;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, remaining)));
    }
    return await this.isPortInUse(port);
  }

  /**
   * 轮询连接：在总超时时间内多次尝试，一旦成功立即返回，避免等满超时
   */
  private async connectWithPolling(
    config: WeappConnectionConfig,
    timeoutMs: number,
    log: ToolLogger,
    intervalMs: number = 1000,
    perAttemptTimeoutMs: number = 5000
  ): Promise<MiniProgramInstance> {
    const deadline = Date.now() + timeoutMs;
    let lastError: Error | undefined;
    let attempt = 0;

    while (Date.now() < deadline) {
      attempt++;
      const remaining = deadline - Date.now();
      const attemptTimeout = Math.max(500, Math.min(remaining, perAttemptTimeoutMs));
      try {
        log.debug(`Connect attempt ${attempt} (timeout ${attemptTimeout}ms, remaining ${remaining}ms)`);
        const instance = await this.connectWithTimeout(config, attemptTimeout);
        log.info(`Connected on attempt ${attempt}`);
        return instance;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        log.debug(`Connect attempt ${attempt} failed: ${lastError.message}`);
        const left = deadline - Date.now();
        if (left <= 0) break;
        await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, left)));
      }
    }

    throw lastError ?? new Error(`Connection timeout after ${timeoutMs}ms`);
  }

  /**
   * 带超时控制的 WebSocket 连接
   */
  private async connectWithTimeout(
    config: WeappConnectionConfig,
    timeoutMs: number = 15000
  ): Promise<MiniProgramInstance> {
    let timer: NodeJS.Timeout | null = null;
    const timeoutPromise = new Promise<MiniProgramInstance>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Connection timeout after ${timeoutMs}ms`)), timeoutMs);
    });

    try {
      const result = await Promise.race([
        automator.connect({ wsEndpoint: config.wsEndpoint! }),
        timeoutPromise
      ]);
      if (timer) clearTimeout(timer);
      return result;
    } catch (e) {
      if (timer) clearTimeout(timer);
      throw e;
    }
  }

  /**
   * 验证连接是否真的可用
   */
  private async isConnectionAlive(): Promise<boolean> {
    try {
      if (!this.miniProgram) return false;
      let timer: NodeJS.Timeout | null = null;
      const timeoutPromise = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 3000);
      });

      try {
        const page = await Promise.race([
          this.miniProgram.currentPage(),
          timeoutPromise
        ]);
        if (timer) clearTimeout(timer);
        return page !== null && page !== undefined;
      } catch (e) {
        if (timer) clearTimeout(timer);
        throw e;
      }
    } catch {
      return false;
    }
  }

  private async launch(
    config: WeappConnectionConfig,
    log: ToolLogger
  ): Promise<MiniProgramInstance> {
    const projectPath = path.resolve(config.projectPath!);
    if (process.platform === "win32") {
      // Node requires an explicit command interpreter for the Windows CLI batch file.
      await fs.promises.access(projectPath);
      const port = await findLaunchPort(config.port);
      await launchDevTools({ ...config, projectPath }, port);
      return this.connectWithPolling(
        { ...config, wsEndpoint: "ws://127.0.0.1:" + port },
        config.timeout ?? 30000,
        log
      );
    }

    try {
      return await automator.launch({
        cliPath: config.cliPath,
        projectPath,
        timeout: config.timeout,
        port: config.port,
        account: config.account,
        ticket: config.ticket,
        trustProject: config.trustProject,
        args: config.args,
        cwd: config.cwd,
      });
    } catch (error) {
      // The SDK may append CLI output containing private launch settings.
      if (error instanceof Error && error.message.includes("\ncli output:")) {
        throw new Error(error.message.split("\ncli output:")[0]);
      }
      throw error;
    }
  }

  private withRecoveryTag(tag: string, message: string): string {
    return `[${tag}] ${message}`;
  }

  private async isPortInUse(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = net.createConnection({ host: "127.0.0.1", port });
      let resolved = false;

      const finish = (connected: boolean) => {
        if (resolved) {
          return;
        }
        resolved = true;
        socket.removeAllListeners();
        socket.destroy();
        resolve(connected);
      };

      socket.setTimeout(1000);
      socket.once("connect", () => finish(true));
      socket.once("timeout", () => finish(false));
      socket.once("error", () => finish(false));
    });
  }

  private getConfiguredPort(config: WeappConnectionConfig): number {
    if (typeof config.port === "number") {
      return config.port;
    }

    if (config.wsEndpoint) {
      try {
        const endpoint = new URL(config.wsEndpoint);
        if (endpoint.port) {
          return Number(endpoint.port);
        }
        if (endpoint.protocol === "wss:") {
          return 443;
        }
        if (endpoint.protocol === "ws:") {
          return 80;
        }
      } catch {
      }
    }

    return 9420;
  }

  private async isValidWeappProject(projectPath: string): Promise<boolean> {
    const configPath = path.join(projectPath, "project.config.json");
    
    try {
      await fs.promises.access(configPath, fs.constants.F_OK);
      const content = await fs.promises.readFile(configPath, "utf-8");
      const config = JSON.parse(content);
      return !!(config.appid || config.projectname);
    } catch {
      return false;
    }
  }
  
  /**
   * 从 macOS 和 Windows 的 WeappLocalData 读取项目。
   */
  private async listProjectsFromWeappLocalData(): Promise<{ path: string; name: string }[]> {
    const projects: { path: string; name: string }[] = [];
    
    // 定位 WeappLocalData 目录的父目录
    let userDataBasePath: string;
    
    if (process.platform === 'darwin') {
      const macOSPath1 = path.join(
        os.homedir(),
        "Library",
        "Application Support",
        WeappAutomatorManager.WECHAT_DEVTOOLS_DIR
      );
      const macOSPath2 = path.join(
        os.homedir(),
        "Library",
        "Containers",
        "com.tencent.xinWeChat",
        "Data",
        "Library",
        "Application Support",
        "com.tencent.xinWeChat"
      );
      
      try {
        await fs.promises.access(macOSPath1);
        userDataBasePath = macOSPath1;
      } catch {
        userDataBasePath = macOSPath2;
      }
    } else {
      // Windows: C:\Users\{username}\AppData\Local\{WECHAT_DEVTOOLS_DIR}\User Data
      userDataBasePath = path.join(
        os.homedir(),
        "AppData",
        "Local",
        WeappAutomatorManager.WECHAT_DEVTOOLS_DIR,
        "User Data"
      );
    }
    
    // 查找所有 hash 子目录（可能有多个）
    const weappLocalDataPaths: string[] = [];
    try {
      const entries = await fs.promises.readdir(userDataBasePath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory() && /^[a-f0-9]{32}$/i.test(entry.name)) {
          weappLocalDataPaths.push(path.join(userDataBasePath, entry.name, "WeappLocalData"));
        }
      }
    } catch (error) {
      console.warn(`[MpListProjects] 读取 User Data 目录失败: ${(error as Error).message}`);
    }
    
    // 遍历所有 WeappLocalData 目录收集项目
    for (const weappLocalDataPath of weappLocalDataPaths) {
      try {
        const files = await fs.promises.readdir(weappLocalDataPath);
        const localStorageFiles = files.filter(f => f.startsWith('localstorage_') && f.endsWith('.json'));
        
        for (const file of localStorageFiles) {
          try {
            const filePath = path.join(weappLocalDataPath, file);
            const content = await fs.promises.readFile(filePath, 'utf-8');
            const data = JSON.parse(content);
            
            // 遍历 JSON 对象，查找项目信息
            for (const [key, value] of Object.entries(data)) {
              // 跳过明显不是项目路径的键（如数字时间戳）
              if (/^\d+$/.test(key)) continue;
              
              const projectInfo = value as any;
              if (projectInfo && (projectInfo.projectPath || projectInfo.projectName)) {
                const projectPath = projectInfo.projectPath || key;
                const projectName = projectInfo.projectName || projectInfo.appName || path.basename(projectPath);
                
                // 验证项目有效性
                if (await this.isValidWeappProject(projectPath)) {
                  if (!projects.find(p => p.path === projectPath)) {
                    projects.push({ path: projectPath, name: projectName });
                  }
                }
              }
            }
          } catch (error) {
            console.warn(`[MpListProjects] 解析 localstorage 文件失败: ${file}, error: ${(error as Error).message}`);
          }
        }
      } catch (error) {
        console.warn(`[MpListProjects] 读取 WeappLocalData 目录失败: ${weappLocalDataPath}, error: ${(error as Error).message}`);
      }
    }
    
    return projects;
  }

  /**
   * 优先读取 WeappLocalData，缺少项目记录时查找本地配置和常用目录。
   */
  async listRecentProjects(): Promise<{ path: string; name: string }[]> {
    const weappLocalDataProjects = await this.listProjectsFromWeappLocalData();
    if (weappLocalDataProjects.length > 0) {
      return weappLocalDataProjects.slice(0, 10);
    }
    
    const projects: { path: string; name: string }[] = [];
    const startTime = Date.now();
    const SCAN_TIMEOUT_MS = 5000;
    const MAX_DEPTH = 2;
    
    const isTimeout = () => Date.now() - startTime > SCAN_TIMEOUT_MS;
    
    const scanDir = async (dir: string, depth = 0): Promise<void> => {
      if (depth > MAX_DEPTH || isTimeout()) return;
      
      try {
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (isTimeout()) return;
          if (entry.isDirectory()) {
            const fullPath = path.join(dir, entry.name);
            const isValid = await this.isValidWeappProject(fullPath);
            if (isValid) {
              if (!projects.find(p => p.path === fullPath)) {
                projects.push({ path: fullPath, name: entry.name });
              }
            } else if (depth < MAX_DEPTH) {
              await scanDir(fullPath, depth + 1);
            }
          }
        }
      } catch {
        // 忽略权限错误
      }
    };
    
    // 微信开发者工具的用户数据目录
    const userDataPath = path.join(
      os.homedir(),
      "AppData",
      "Local",
      "微信开发者工具",
      "User Data"
    );
    
    let userDataDir = userDataPath;
    try {
      const exists = await fs.promises.access(userDataPath).then(() => true).catch(() => false);
      if (!exists) {
        userDataDir = userDataPath;
      } else {
        const entries = await fs.promises.readdir(userDataPath, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory() && /^[a-f0-9]{32}$/i.test(entry.name)) {
            userDataDir = path.join(userDataPath, entry.name);
            break;
          }
        }
      }
    } catch {
      // 忽略错误
    }
    
    const possiblePaths = [
      path.join(userDataDir, "Default", "Local Storage", "weapp-devtools-state"),
      path.join(userDataDir, "weapp-devtools-state"),
      path.join(userDataDir, "Default", "Preferences"),
    ];
    
    for (const statePath of possiblePaths) {
      if (isTimeout()) break;
      try {
        const exists = await fs.promises.access(statePath).then(() => true).catch(() => false);
        if (exists) {
          const content = await fs.promises.readFile(statePath, "utf-8");
          const data = JSON.parse(content);
          
          if (data.recentProjects || data.recent || data.projects) {
            const recentList = data.recentProjects || data.recent || data.projects;
            if (Array.isArray(recentList)) {
              for (const item of recentList) {
                if (isTimeout()) break;
                const projectPath = item.path || item.projectPath || item;
                const projectName = item.name || item.projectName || path.basename(projectPath);
                
                if (projectPath) {
                  const isValid = await this.isValidWeappProject(projectPath);
                  if (isValid && !projects.find(p => p.path === projectPath)) {
                    projects.push({ path: projectPath, name: projectName });
                  }
                }
              }
            }
          }
        }
      } catch {
        // 继续尝试下一个路径
      }
    }
    
    if (projects.length === 0 && !isTimeout()) {
      const commonDirs = [
        path.join(os.homedir(), "Documents", "WeChatProjects"),
        path.join(os.homedir(), "Desktop"),
      ];
      
      for (const dir of commonDirs) {
        if (isTimeout()) break;
        try {
          await scanDir(dir, 0);
        } catch {
          // 忽略错误
        }
      }
    }
    
    return projects.slice(0, 10);
  }
  
  /**
   * 获取默认项目路径
   */
  async getDefaultProject(): Promise<string | null> {
    return this.loadProjectPath();
  }
  
  /**
   * 设置默认项目路径
   */
  async setDefaultProject(projectPath: string): Promise<boolean> {
    if (!(await this.isValidWeappProject(projectPath))) {
      return false;
    }
    await this.saveProjectPath(projectPath);
    return true;
  }

  /**
   * 格式化项目选择响应（标准化 Response Tags 格式）
   */
  private formatProjectSelectionResponse(
    projects: { path: string; name: string }[],
    defaultProject?: string | null
  ): string {
    if (projects.length === 1) {
      return `[ONLY_ONE_PROJECT]
检测到您的小程序项目列表只有一个：

📁 ${projects[0].name}
   ${projects[0].path}

请选择操作：
A. 使用该项目
B. 重新选择其他项目
C. 输入新项目路径`;
    }

    if (defaultProject) {
      return `[DEFAULT_PROJECT_CONFIGURED]
您已配置默认项目：
📁 ${path.basename(defaultProject)}
   ${defaultProject}

请选择操作：
A. 使用默认项目（继续）
B. 重新选择项目（从列表选）
C. 输入新项目路径`;
    }

    if (projects.length > 1) {
      const projectList = projects.map((p, i) => `${i + 1}|${p.name}|${p.path}`).join("\n");
      return `[SELECTION_REQUIRED]
请选择小程序项目：

${projectList}

请输入编号（如：1）或项目完整路径：`;
    }

    return `[PROJECT_LIST_EMPTY]
未检测到小程序项目。

可能的原因：
• 微信开发者工具尚未打开过任何项目
• 新安装的开发者工具

请选择操作：
A. 我已打开开发者工具（重新检测）
B. 帮我打开开发者工具
C. 直接输入项目路径`;
  }

  private attachLogging(miniProgram: MiniProgramInstance, log: ToolLogger) {
    miniProgram.on("console", (event: unknown) => {
      const serialized = toSerializable(event);
      const args = (event as any)?.args;
      const logEntry: ConsoleLogEntry = {
        type: typeof (event as any)?.type === "string" ? (event as any).type : "log",
        message: Array.isArray(args) ? args.map(arg => typeof arg === "string" ? arg : JSON.stringify(arg)).join(" ") : String(serialized),
        timestamp: Date.now(),
        data: serialized,
      };
      
      // 保存日志，限制数量
      this.consoleLogs.push(logEntry);
      if (this.consoleLogs.length > this.maxLogs) {
        this.consoleLogs.shift();
      }
      
      log.debug("Mini Program console event", {
        event: serialized,
      });
    });
    miniProgram.on("exception", (event: unknown) => {
      const serialized = toSerializable(event);
      const logEntry: ConsoleLogEntry = {
        type: "exception",
        message: typeof (event as any)?.message === "string" ? (event as any).message : String(serialized),
        timestamp: Date.now(),
        data: serialized,
      };
      
      // 保存异常日志
      this.consoleLogs.push(logEntry);
      if (this.consoleLogs.length > this.maxLogs) {
        this.consoleLogs.shift();
      }
      
      log.error("Mini Program exception", {
        event: serialized,
      });
    });
  }
}

type MiniProgramInstance = Awaited<ReturnType<typeof automator.launch>>;
type PageInstance = NonNullable<
  Awaited<ReturnType<MiniProgramInstance["currentPage"]>>
>;

function toSerializable(value: unknown): SerializableValue {
  if (value === null || value === undefined) {
    return value as SerializableValue;
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toSerializable(item)) as SerializableValue;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([key, val]) => [key, toSerializable(val)]
    );
    return Object.fromEntries(entries) as SerializableValue;
  }
  return String(value) as SerializableValue;
}

function isSameConfig(
  a: WeappConnectionConfig,
  b: WeappConnectionConfig
): boolean {
  return (
    a.mode === b.mode &&
    a.cliPath === b.cliPath &&
    a.projectPath === b.projectPath &&
    a.wsEndpoint === b.wsEndpoint &&
    a.timeout === b.timeout &&
    a.port === b.port &&
    a.account === b.account &&
    a.ticket === b.ticket &&
    a.trustProject === b.trustProject &&
    a.cwd === b.cwd &&
    a.autoClose === b.autoClose &&
    areArgsEqual(a.args, b.args)
  );
}

function areArgsEqual(a?: string[], b?: string[]): boolean {
  if (!a && !b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  if (a.length !== b.length) {
    return false;
  }
  return a.every((value, index) => value === b[index]);
}
