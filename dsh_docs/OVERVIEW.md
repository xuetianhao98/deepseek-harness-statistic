# OVERVIEW —— 项目概述

> 本文件是 dsh_docs 的概述文档，包含以下四部分。填写后随代码改动保持同步。

## 1. 概述

**deepseek-harness-statistic** 是一个 DeepSeek Harness（DSH）插件，用于在 DSH 内可视化用户自己的 token 用量。

- 入口：DSH 左侧边栏的用量图标（`sidebar.panellist`，id `statistic`，order 40），点击后在中间列打开 `main` 面板页面。
- 页面内容：上方是 Git 贡献图风格的每日热力图（滚动显示最近 120 天，周一起始），配色为 DeepSeek 蓝白——白色/浅蓝 → 深蓝代表用量由低到高；下方用一组蓝色 Tab 选择**全周期、本月、本周、当天**，只展示选中周期的总 token 用量、输入/输出/缓存拆分、模型调用次数，以及**分模型用量占比的环形图**（含图例）。
- 数据来源：DSH 会话日志。Host 层通过 `ctx.sessionPersistence` 读取本机 `$DSH_HOME/sessions` 中每个会话的持久化日志，只统计 `assistant/message` 事件上报的 `usage`。整个插件只读本机数据，不发起任何外部网络请求。

技术选型：

- Host 半：纯 Node.js ESM，无第三方依赖，只使用 DSH 提供的服务（`sessionPersistence`、`webServer`、`connection`）与 Node 内置模块。
- Client 半：单文件 `client.js`，手工编写的 `window.__ModuleLoader__.load(...)` 模块，不使用构建工具、不带依赖；React 由页面模块表提供（`require('react')`）；样式通过注入 `<style data-plugin-css="deepseek-harness-statistic">` 提供。
- 数据聚合规则集中在 `lib/aggregate.js`（纯函数，可单测），缓存与 I/O 在 `lib/usage-store.js`，HTTP 在 `lib/api.js`。

开发环境 / 运行环境：

- DSH 0.2.2-rc.5（profile `web`），Node v24.20.0。
- 插件以 bundle 形式安装：profile `web` 的 `package.json` 依赖是 `github:xuetianhao98/deepseek-harness-statistic`，`pnpm-lock.yaml` 固定到具体提交；更新走 `plugin_manager` 的 `remove_bundle` + `install_bundle`（重新解析默认分支 HEAD），`dsh_docs` 不在发布包的 `files` 里，所以只改文档不需要重装。**本地改动不会自动进入 profile**：要先 commit + push 再重装，当前安装的提交见 `packaging/bundle-and-display.md`；Client 半改动生效还需刷新页面。

## 2. 项目结构

```
deepseek-harness-statistic/
├── package.json          # 包清单：exports（./、./client、locale、icon）、files、dsh.bundle.patch、dsh.client
├── cordis.patch.yml      # bundle 补丁：插入 Host 行 deepseek-harness-statistic 及默认 config
├── index.js              # Host 入口：配置归一化、装配 store / HTTP 路由 / 刷新定时器 / session/event 钩子
├── lib/
│   ├── aggregate.js      # 纯函数：usage 抽取、本地日键、周期起点、overview 组装（冻结契约）
│   ├── usage-store.js    # 增量缓存：按 revision/eventCount 跳过未变化会话，限额并发读取，脏标记重读
│   └── api.js            # HTTP：/statistic/api 前缀路由（health、overview），连接校验与错误 JSON
├── client.js             # 浏览器半：侧边栏图标 + 页面（热力图、周期汇总、状态、i18n、主题色板）
├── locale/
│   ├── en.json           # Plugin Manager 展示元数据（英文）
│   └── zh.json           # Plugin Manager 展示元数据（中文）
├── icon.svg              # 插件图标（36×36 热力图网格，currentColor 无关的蓝色阶）
├── docs/
│   ├── DETAIL.md         # 英文详情页文档（仅一行特性图）
│   ├── DETAIL.zh.md      # 中文详情页文档（仅一行特性图）
│   └── preview.svg       # 无文字特性图（640×300），两个语言文档共用
├── test/
│   └── aggregate.test.js # node --test 单测：抽取规则、周期边界、分模型折叠、空数据
├── README.md             # 使用者向说明：数据来源、配置项、安装、开发
└── dsh_docs/             # 本目录
```

## 3. 开发规则

- **语言与模块**：Node.js ESM（`"type": "module"`）。Host 侧只允许 Node 内置模块与包内相对导入；`lib/aggregate.js` 必须保持零导入、零 I/O、零时钟读取（`now` 由调用方传入）。
- **不引入依赖**：`package.json` 没有 `dependencies`，不添加构建工具；`client.js` 必须是可直接被模块加载器执行的成品文件。
- **资源注册**：Host 侧所有路由、监听、定时器都必须放在 `ctx.effect(...)` / `ctx.on(...)` 中并返回清理函数；Client 侧样式、字典、主题色板同样放在 `ctx.effect` 中并在卸载时移除。
- **契约优先**：`/statistic/api/overview` 的 JSON 形状是 Host 与 Client 之间冻结的契约。修改任一字段时，必须同步修改 `lib/aggregate.js`、`lib/api.js`、`client.js` 与本目录下 `host/`、`client/` 文档。
- **统计范围**：默认只统计 DeepSeek 账号（provider `deepseek-account`）的用量，第三方路由（如 `deeproute`、`deeproute-office`）不计入；范围由配置 `includeProviders` 控制（空数组 = 全部 provider），页面 meta 行会显示当前范围。
- **数据单位**：单条消息 token 数 = `usage.totalTokens`，缺失时回退为 `inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens`；同时保留 `inputTokens`、`outputTokens`、`cacheTokens`（= cache read + cache write）三个分项，保证 `tokens = 输入 + 输出 + 缓存`；`requests` 表示带 usage 的 `assistant/message` 条数（即模型调用次数），页面按此措辞展示；所有数字保持整数，不静默取整。
- **时间**：日键、周起点、月起点一律使用 Host 进程本地时区，通过 `getFullYear/getMonth/getDate` 计算，禁止对 UTC ISO 字符串切片；周一为一周起点。
- **样式**：页面 chrome 只使用 host 主题 token（`--dsw-alias-*`）；仅热力图数据色阶允许字面色值，且必须以 `{light, dark}` 成对通过 `ctx.theme.overrideTokens` 注册，并在 CSS 中给出回退值。
- **测试**：`npm test`（即 `node --test test/*.test.js`）。改动 `lib/aggregate.js` 或周期语义时必须补/改单测；Host 侧改动后至少运行 `node --check` 全部入口文件。Client 改动后运行 `node --check client.js`。
- **发布**：本包为 `private` 本地 bundle，通过 `plugin_manager`（`install_bundle`，target 为本目录绝对路径）安装；不需要 npm 发布步骤。

## 4. 禁止行为

- 禁止在 Host 侧直接读写 `session.v4.jsonl.zstd` 文件或自行实现 zstd 多帧解码；一律通过 `ctx.sessionPersistence`，否则会偏离 DSH 的存储语义（torn tail、继承前缀、格式迁移）。
- 禁止解析会话日志之外的数据源（如浏览器缓存、分析服务）来补数字；会话日志是唯一事实来源。
- 禁止在 `client.js` 中 `require`/`import` 任何 `@deepseek-ai/*` 包（尤其 `dsh-client-ui-primitives`），也禁止更换应用根节点或向 `document.body` 追加第二个应用。
- 禁止把热力图配色写死为单一模式：必须提供 `{light, dark}` 两套值并经主题服务注册。
- 禁止在页面中写死用户可见文案；所有可见文本必须经 `ctx.locale` 字典（zh/en 双语齐全）。
- 禁止向外部网络发送任何用量数据；插件只允许访问本机 Host 自身路由。
- 禁止在 dsh_docs 中手工编辑 `NOTICE`（由 `dsh_docs_notice` 生成）。
- 禁止为了迁就文档而修改代码；文档与代码不一致时以代码为准并修正文档。
