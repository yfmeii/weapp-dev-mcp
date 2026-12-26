# 微信小程序 MCP 服务器

本服务器基于 FastMCP，通过 [`miniprogram-automator`](https://www.npmjs.com/package/miniprogram-automator) 连接微信开发者工具，供 AI 助手导航、检查和操作小程序页面。

## 建议迁移到微信开发者工具 Skill

微信官方提供的「微信开发者工具 Skill」随开发者工具 Nightly 发布，可在 Cursor、Claude 等环境中打开项目、编译、操作模拟器、查看日志、预览、上传和使用云开发功能。详见[微信开发者工具 Skill 公测公告](https://developers.weixin.qq.com/community/develop/doc/000e4a112a80103ee355ee95361800)。

### 官方接入（两步）

1. **升级开发者工具**  
   下载 [Nightly Electron Build **2.02.2607032** 及以上](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)。

2. **安装 Skill（二选一）**  
   - **命令行（推荐）**：终端执行 `wechatide`，把输出的 Skill 目录交给你的 AI Agent 安装。  
   - **图形界面**：开发者工具菜单 → **「导出开发者工具 Skill」** → 导入到 Agent。

macOS 上 Skill 常见路径示例：

```text
/Applications/wechatwebdevtools.app/Contents/Resources/app.asar.unpacked/wechatide-skill
```

调用示例（具体以 `wechatide` / Skill 文档为准）：

```bash
wechatide                                    # 查看 Skill 路径与可用工具
wechatide -c Cursor -t check_devtools_status # 检查登录与环境
```

---

## 前置要求

- 已安装微信开发者工具。通过 MCP 启动项目时需能访问 `cli` 或 `cli.bat`
- 本地已安装 Node.js（>= 22.19.0）和 `npm`
- 有可以在开发者工具中打开的小程序项目

## 快速开始（npm 包）

### 使用 npx 运行

```bash
npx -y @yfme/weapp-dev-mcp
```

### 安装到项目/全局

```bash
npm install -g @yfme/weapp-dev-mcp
weapp-dev-mcp
```

或作为项目依赖：

```bash
npm install --save-dev @yfme/weapp-dev-mcp
npx @yfme/weapp-dev-mcp
```

## MCP 客户端集成

在微信开发者工具的「设置 → 安全设置 → 服务端口」中开启 HTTP 调试和自动化测试。根据项目的启动方式选择连接模式。

- `connect` 连接指定的 WebSocket 端点。项目已打开或客户端限制 CLI 访问时，建议使用此模式。
- `launch` 通过微信开发者工具 CLI 启动指定项目。需要 MCP 服务器能够执行本机的 CLI。

### 连接已运行的项目

如果项目尚未开启自动化服务，可在终端运行对应的命令。请将项目路径替换为实际路径。

**macOS**

```bash
/Applications/wechatwebdevtools.app/Contents/MacOS/cli auto --project /path/to/your/project --auto-port 9420
```

**Windows**

```cmd
"C:\Program Files (x86)\Tencent\微信web开发者工具\cli.bat" auto --project "C:\path\to\your\project" --auto-port 9420
```

在 MCP 客户端中添加以下配置，确保 WebSocket 端口与 `--auto-port` 一致。

```json
{
  "mcpServers": {
    "weapp-dev": {
      "command": "npx",
      "args": ["-y", "@yfme/weapp-dev-mcp"],
      "env": {
        "WEAPP_WS_ENDPOINT": "ws://localhost:9420"
      }
    }
  }
}
```

### 按需自动启动

在 `connect` 模式下，设置 `WEAPP_AUTOLAUNCH=true` 后，服务器会检查本机自动化端口。如果端口空闲，服务器会启动指定的项目，轮询端口并尝试连接。项目目录应包含有效的 `project.config.json`。

```json
{
  "mcpServers": {
    "weapp-dev": {
      "command": "npx",
      "args": ["-y", "@yfme/weapp-dev-mcp"],
      "env": {
        "WEAPP_WS_ENDPOINT": "ws://localhost:9420",
        "WEAPP_AUTOLAUNCH": "true",
        "WEAPP_PROJECT_PATH": "D:\\path\\to\\your\\project"
      }
    }
  }
}
```

未指定项目路径时，自动启动会优先使用 `mp_setDefaultProject` 保存的默认项目。如果没有默认项目且只有一个最近项目，服务器会使用该项目。收到项目选择提示时，调用 `mp_ensureConnection`，将提示中的编号或完整路径传给 `projectSelection`。

### 直接启动项目

使用 `launch` 模式时，将 MCP 配置中的 `env` 替换为以下内容。也可以在调用 `mp_ensureConnection` 时通过 `connection.projectPath` 指定项目目录。

```json
{
  "WEAPP_AUTOMATOR_MODE": "launch",
  "WEAPP_PROJECT_PATH": "/path/to/your/project"
}
```

### 工具权限

建议在 Claude Code 等客户端保留逐次确认。批准前核对目标项目、连接地址和操作参数，尤其是写入文件、修改数据或调用小程序方法的操作。如果已配置自动批准，请检查客户端的权限列表，按需移除授权。

### 环境变量

在 MCP 客户端的服务器配置中设置 `env`。使用自动化会话的工具可通过 `connection.projectPath` 和 `connection.wsEndpoint` 指定项目目录和 WebSocket 端点。若服务器显式设置 `WEAPP_AUTOMATOR_MODE=connect`，或仅通过 `WEAPP_WS_ENDPOINT` 选择模式，工具调用只能使用 `connect`。

`cliPath`、`args`、`cwd`、`autoLaunch`、`trustProject`、`account` 和 `ticket` 仅通过服务器环境变量配置。请从 `connection` 中移除这些字段，按下表设置需要的选项。

在 Windows 上启动时，服务器会拒绝含有 `&`、`|`、`>` 等命令行特殊字符的参数。若遇到此错误，请检查项目路径和启动参数。

| 变量 | 说明 |
| --- | --- |
| `WEAPP_AUTOMATOR_MODE` | 可选 `launch` 或 `connect`。未指定模式时，有 WebSocket 端点则使用 `connect`，否则使用 `launch`。 |
| `WEAPP_WS_ENDPOINT` | `connect` 模式的 WebSocket 端点，例如 `ws://localhost:9420`。 |
| `WEAPP_PROJECT_PATH` | 小程序项目目录。 |
| `WECHAT_DEVTOOLS_CLI_PATH` | 微信开发者工具 CLI 的绝对路径。macOS 和 Windows 可使用平台默认路径。 |
| `WEAPP_DEVTOOLS_ARGS` | 额外的 CLI 参数，按空白字符分隔。 |
| `WEAPP_DEVTOOLS_CWD` | 开发者工具进程的工作目录。 |
| `WEAPP_DEVTOOLS_PORT` | 开发者工具自动化端口。自动启动时请与 WebSocket 端点的端口保持一致。 |
| `WEAPP_DEVTOOLS_TIMEOUT` | `launch` 模式的启动超时，默认 30000 毫秒。 |
| `WEAPP_AUTO_ACCOUNT` | 自动登录账号，传给 `--auto-account`。 |
| `WEAPP_DEVTOOLS_TICKET` | 启动票据，传给 `--ticket`。 |
| `WEAPP_TRUST_PROJECT` | 设为 `true` 时必须同时设置 `WEAPP_PROJECT_PATH`，仅对该目录启用 `--trust-project`。 |
| `WEAPP_AUTOCLOSE` | 设为 `true` 时，每次工具调用后关闭自动化会话。 |
| `WEAPP_AUTOLAUNCH` | 在 `connect` 模式下设为 `true`，可在本机端口空闲时启动开发者工具。 |
| `WEAPP_LAUNCH_TIMEOUT` | 自动启动后等待端口就绪的超时，默认 45000 毫秒。 |
| `WEAPP_CONNECT_TIMEOUT` | `connect` 模式的连接超时，默认 45000 毫秒。 |

## 可用工具

### 应用工具（Application Tools）

- `mp_ensureConnection` – 检查自动化会话，可用 `reconnect: true` 强制重连
- `mp_navigate` – 在小程序内导航，支持 `navigateTo`、`redirectTo`、`reLaunch`、`switchTab` 或 `navigateBack`
- `mp_screenshot` – 捕获屏幕截图并返回（或保存到磁盘）；若微信开发者工具的自动化截图接口失败或超时，请改用客户端/系统提供的截图 API 截取开发者工具模拟器区域
- `mp_callWx` – 调用微信小程序 API 方法（如 `wx.showToast`）
- `mp_mockWxMethod` – 用 `action: "mock"` 设置 `wx.request` 规则，用 `action: "restore"` 恢复原方法
- `mp_getLogs` – 获取小程序控制台日志，可选择获取后清除
- `mp_currentPage` – 获取页面路径、查询参数、尺寸、滚动位置、渲染器和 Skyline 诊断信息。设置 `withData: true` 可额外返回页面数据
- `mp_listProjects` – 列出微信开发者工具中的最近项目，方便选择项目目录
- `mp_setDefaultProject` – 为自动启动设置默认项目目录

### 页面工具（Page Tools）

- `page_getElement` – 通过选择器获取页面元素，返回元素摘要信息（tagName、text、value、size、offset）；设置 `withWxml: true` 可额外返回完整 outerWxml；支持 `[index=N]`，索引从 0 开始
- `page_getElements` – 通过选择器获取页面元素数组，返回每个元素的摘要信息；设置 `withWxml: true` 可额外返回每个元素的完整 outerWxml；支持 `[index=N]`
- `page_getElementByXpath` – 通过 XPath 获取页面第一个匹配元素，适合按文本、属性、层级关系、ancestor/following 等表达式定位；设置 `withWxml: true` 可额外返回完整 outerWxml
- `page_getElementsByXpath` – 通过 XPath 获取页面匹配元素数组，返回每个元素的摘要信息；设置 `withWxml: true` 可额外返回每个元素的完整 outerWxml
- `page_waitElement` – 等待页面元素出现，支持 `[index=N]`。可用 `timeout` 和 `retryInterval` 设置超时和重试间隔（毫秒）
- `page_waitTimeout` – 等待指定的毫秒数
- `page_getData` – 获取当前页面的数据对象，可指定嵌套路径，如 `user.name`
- `page_setData` – 使用 `setData` 更新当前页面的数据
- `page_callMethod` – 调用当前页面实例上暴露的方法

### 元素工具（Element Tools）

- `element_tap` – 点击 CSS 选择器匹配的元素。支持 `[index=N]`，可用 `waitMs` 设置点击后的等待时间（毫秒）
- `element_input` – 向元素输入文本（适用于 `input` 和 `textarea` 组件）
- `element_callMethod` – 调用自定义组件实例的方法
- `element_getData` – 获取自定义组件实例的渲染数据
- `element_setData` – 设置自定义组件实例的渲染数据
- `element_getInnerElement` – 获取元素内的元素（相当于 `element.$(selector)`），返回元素摘要信息；设置 `withWxml: true` 可额外返回完整 outerWxml
- `element_getInnerElements` – 获取元素内的元素数组（相当于 `element.$$(selector)`），返回元素摘要信息；设置 `withWxml: true` 可额外返回每个元素的完整 outerWxml
- `element_getWxml` – 获取元素 WXML（内部或外部）
- `element_getStyles` – 获取元素的 CSS 样式值，names 参数为样式名数组（如 `['color', 'fontSize']`）
- `element_scrollTo` – 滚动 scroll-view 组件到指定位置（x, y）
- `element_getAttributes` – 获取元素的特性值，names 参数为特性名数组（如 `['class', 'id', 'data-index']`）
- `element_getBoundingClientRect` – 获取元素相对于视口的边界矩形信息（left、top、width、height、right、bottom），考虑 CSS transform 变换；选择器支持微信小程序 SelectorQuery 子集（ID、class、连续 class、子代、后代、跨自定义组件后代和并集选择器）

#### `element_getBoundingClientRect` 选择器规则

`selector` 和 `innerSelector` 使用微信小程序 `SelectorQuery.select` 的选择器子集：

- ID 选择器：`#the-id`
- class 选择器：`.a-class`
- 连续 class：`.a-class.another-class`
- 子代选择器：`.the-parent > .the-child`
- 后代选择器：`.the-ancestor .the-descendant`
- 跨自定义组件后代选择器：`.the-ancestor >>> .the-descendant`
- 多选择器并集：`#a-node, .some-other-nodes`

不支持标签选择器（如 `view`）、属性选择器、伪类、相邻/兄弟选择器。若目标元素位于自定义组件内部，建议 `selector` 指向当前页面 WXML 中直接引用的组件节点，再用 `innerSelector` 定位组件内部元素。

### Mock 网络请求

以下示例使用 `mp_mockWxMethod` 模拟 `wx.request` 的响应。

```json
{
  "action": "mock",
  "method": "request",
  "requestRules": [
    {
      "url": "/api/user",
      "match": "contains",
      "method": "GET",
      "statusCode": 200,
      "data": {
        "id": 1,
        "name": "test"
      }
    }
  ]
}
```

`match` 支持 `contains`、`exact`、`regex`。命中规则的请求会返回配置的成功响应；未命中规则时透传原始 `wx.request`。需要恢复时：

```json
{
  "action": "restore",
  "method": "request"
}
```

## 使用技巧

### 一般提示

- 推荐首先调用 `mp_ensureConnection` 来验证连接并查看系统/页面详情
- 使用 `WEAPP_AUTOCLOSE=true` 适合无状态的一次性交互
- **导航时始终使用绝对路径**（以 `/` 开头）：`/pages/mine/mine`
- tabBar 页面使用 `switchTab`，普通页面使用 `navigateTo`

### 操作自定义组件

操作自定义组件时，有两种方法：

#### 方法一：使用 `innerSelector` 参数（推荐）

适用于 `element_tap`、`element_input`、`element_getWxml` 等工具：

```json
{
  "selector": "#my-component",
  "innerSelector": ".inner-button"
}
```

- `selector`：自定义组件的选择器
- `innerSelector`：组件内部元素的选择器

#### 方法二：使用元素内查询工具

适用于 `element_getInnerElement` 和 `element_getInnerElements`：

```json
{
  "selector": "#my-component",
  "targetSelector": ".inner-button"
}
```

#### 限制说明

- `page_waitElement` **不适用于**自定义组件内部元素。请使用 `page_waitTimeout` 配合元素查询工具进行轮询检查。
