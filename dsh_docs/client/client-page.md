# Client：页面结构与数据流（`client.js`）

`client.js` 是浏览器半的成品文件（无构建步骤），结构为：常量 → 双语字典 → CSS 字符串 → 格式化/日期工具 → 日历模型 → feed → 组件 → 客户端插件注册。

## 模块与注册

- 模块：`window.__ModuleLoader__.load({ id: 'deepseek-harness-statistic', factory(require) { ... } })`，React 通过 `require('react')` 取得；不引入任何 `@deepseek-ai/*` 包。
- `inject: ['slots', 'locale', 'theme']`。
- `apply(ctx)` 中三个 `ctx.effect`：
  1. `ctx.locale.register(NS, { zh, en })` —— `NS = 'deepseekHarnessStatistic'`，双语各 56 个 key。
  2. `ctx.theme.overrideTokens('deepseek-harness-statistic', HEAT_TOKENS)` —— 热力图 5 级色阶的 light/dark 成对取值；服务不存在时跳过，CSS 回退值仍可渲染。
  3. 注入 `<style data-plugin-css="deepseek-harness-statistic">`，卸载时移除。
- 插槽：
  - `sidebar.panellist`：`{ id: 'statistic', order: 40, label: () => t('panel.title'), locale: NS }`，渲染 20px 图标（`size`/`active` 由侧边栏传入）。
  - `main`：`{ key: 'statistic', locale: NS }`，渲染整页。页面自己做滚动容器（`.dhs-page { height:100%; overflow:auto }`），顶部内边距包含 `var(--dsh-frame-top-clearance, 0px)`。

## 数据流

```
StatisticPage ──useSyncExternalStore──> feed (module level)
   feed.fetch ──GET /statistic/api/overview[?refresh=1]──> Host
```

- `createFeed`：状态 `{ snapshot, loading, refreshing, error }`；`AbortController` 保证同一时刻只有一个请求；手动刷新时若已有请求在飞，则记录 `queuedForce` 并在其结束后补一次强制刷新。
- 首个订阅者出现时才启动 30s 轮询；最后一个订阅者离开时清理定时器、监听与在飞请求。
- “更新于”相对时间：<5s 为“刚刚”，<120s 按秒，<2h 按分钟，再久则显示具体时刻；过期横幅在 90s 内按秒、之后按分钟。
- `document.hidden` 时跳过轮询；`visibilitychange` 回到可见时立即拉一次。
- 失败体处理：HTTP 非 2xx 或 `body.ok === false` 时取 `error.message`（缺失时显示 `HTTP <status>`），进入错误横幅。

## 页面结构（自上而下）

1. **Header**：标题（`page.title`）、`更新于 Ns` 相对时间（由 `generatedAt` 计算，1s tick）、刷新按钮（`?refresh=1`，刷新期间禁用）。
2. **Meta 行**：`scope.providers` 非空时先显示“仅统计 {providers} 的用量”（默认 `deepseek-account`，说明这些数字不含第三方路由）；随后是已统计会话数；`coverage.failed > 0` 时用错误色提示；`coverage.scanning` 时显示“正在扫描会话日志…”。
3. **过期横幅**：`generatedAt` 超过 90s 未更新时提示数据可能过期。
4. **错误横幅**：错误标题 + 消息 + 重试按钮（`role="alert"`）。
5. **首次加载骨架**：三个灰块（`role="status"`）+ 一行说明“正在读取本机会话日志，首次打开可能需要几秒…”（`state.firstScan`）。
6. **热力图区**：滚动窗口为最近 120 天（17–18 列、24px 格子）；标题 + 一行可见说明（`近 120 天 · 周一为首日 · {时区}`），右上角不放色阶图例；栅格本身见 `client/heatmap.md`。
7. **周期汇总区**：蓝色 Tab（全周期 / 本月 / 本周 / 当天）+ 只展示选中周期的统计数字与环形图，见下。

## 周期汇总区：Tab + 环形图

周期不再并列展示，而是用一组蓝色 Tab 选择：`全周期 / 本月 / 本周 / 当天`（`role="tablist"`，选中项 `aria-selected="true"`，蓝色文字 + 底部 2px 蓝色下划线，颜色为 `--dhs-heat-4`，浅色 `#1d4ed8` / 深色 `#a9c8ff`）。只有选中的周期会渲染内容（`role="tabpanel"`），默认选中“全周期”；`←`/`→`（以及 `Home`/`End`）在 Tab 之间移动并同步切换，焦点跟随选中项。

面板为两栏：第一栏固定 `300px`（不是 `max-content`），`align-items: start` 顶部对齐。这是刻意为之——各周期的总量位数不同、`自 YYYY-MM-DD` 只在“本月/本周”出现，若让第一栏按内容自适应，切换 Tab 时环形图会左右跳动；固定列宽 + 顶部对齐后环形图的位置在四个周期下完全一致。窄窗口（≤720px）改为单栏，环形图自然落到统计数字下方。

- **左：统计数字**
  - 总 token 数（24px/600、千分位、`font-variant-numeric: tabular-nums`，深蓝 `--dhs-heat-4`）；
  - 起始日（`自 YYYY-MM-DD`，仅本月/本周有）；
  - **输入 / 输出 / 缓存各占一行**（`<dl>` 两列网格：标签 12px 次级灰、数值 13px 淡蓝 `--dhs-heat-3`，比总量字号小一档）。三行竖排比原来的一行横排更省横向宽度，环形图因此能左移；缓存包含 cache read/write，因此“输入 + 输出 + 缓存”等于总量，若 Host 响应没有 `cacheTokens`（旧版本）则只渲染输入/输出两行；
  - `n 次模型调用`（12px 次级灰）。
- **右：环形统计图**
  - 单个 SVG 圆环（132×132，环宽 16，`stroke-dasharray`/`stroke-dashoffset` 画弧），按该周期各模型 token 占比分配弧长，`rotate(-90)` 从 12 点方向顺时针排列；相邻段之间留一点与后一段长度成比例的间隙（≤2.5 单位），避免极小模型被相邻段吞掉；
  - 间隙只存在于**段与段之间**，且数量恒为 `模型数 − 1`：第 1 段不扣间隙（从路径起点开始画满自己的槽位），之后每段从槽位起点偏移 `gap` 再画 `length − gap`。这样最后一段的终点严格等于路径长度 = 第 1 段的起点，环在 12 点方向**闭合**；如果按对称写法每段都扣间隙，就会在起点/终点接缝处多出一条缝，环看起来被切开、像多了一块空白（全周期下两个模型 99.47%/0.53% 时最明显）；
  - `rows.length === 1` 时 gap 恒为 0，并且不用 `stroke-dasharray` 画弧，而是直接描一整圈——否则 100% 占比时起点与终点之间会留下一条缝；
  - 弧长不设“最小可见长度”：每段只填自己的槽位，因此 0.5 单位以下的极小占比模型也不会越过接缝盖到第 1 段上（它会在图例里体现，弧上只是一条几乎看不见的细线）。以上纯属绘制规则，与 provider 过滤无关：过滤只决定“有哪些模型参与占比”，不改变环的绘制方式；
  - 颜色为 6 级蓝色阶 `--dhs-slice-0…5`（浅色由深到浅、深色由亮到暗，保证最大模型最醒目），通过 `ctx.theme.overrideTokens` 注册，并在 CSS 中给出两套回退色；
  - 环旁边是图例列表（`<ul>`）：色点 + 模型名（多个 provider 共用同一模型名时才加 provider 前缀，过长省略）+ token 数（蓝色）+ 占比百分比；每段弧 `<title>` 给出 `provider/model · tokens · 占比`；
  - 该周期没有用量时（常见于“当天”），**空环仍然绘制**，图例位置改为一行「暂无用量」占位；不整块替换面板，否则切换 Tab 时环形图会消失/跳动。空环的 `aria-label` 直接是「暂无用量」而不是“共 0 个模型”。

周期起点来自快照字段：`all` 无起点；`month` 用 `monthStart`；`week` 用 `weekStart`；`today` 无起点（单日）。

## i18n 与格式化

- 所有可见文本经 `t()`；`locale: NS` 让插槽在语言切换时重渲染。
- 数字：`Intl.NumberFormat`（浏览器区域设置），千分位。
- 时间：`toLocaleTimeString/toLocaleString` 显示“更新于”。
- 日期解析：快照里的 `YYYY-MM-DD` 一律按本地日期解析（`new Date(y, m-1, d)`），禁止 `new Date('2026-12-01')`（那是 UTC）。

## 侧边栏图标

36×36 视图中的 5×4 圆角方块网格，`fill: currentColor` + 每格 `fillOpacity` 分级，因此自动继承侧边栏的激活/非激活色调；不画底纹、不画外框（与官方图标一致）。
