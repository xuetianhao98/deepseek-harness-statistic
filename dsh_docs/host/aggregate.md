# Host：用量抽取与聚合（`lib/aggregate.js`）

纯函数模块：零导入、零 I/O、零时钟读取，`now` 由调用方传入。所有 Host 侧数字最终都出自这里，因此本文件是统计口径的唯一权威。

## 导出函数

### `localDayKey(time) -> 'YYYY-MM-DD'`

把 epoch 毫秒转成 **Host 进程本地时区** 的日键。实现刻意使用 `getFullYear()/getMonth()/getDate()`，而不是裁剪 UTC ISO 字符串——后者在 UTC+8 会把当地 00:00–08:00 的消息算到前一天。

### `extractUsage(events) -> Entry[]`

把一个会话的日志事件折叠成缓存条目数组：

```js
{ t, provider, model, tokens, inputTokens, outputTokens, cacheTokens }
```

规则：

- 只处理 `type === 'assistant/message'` 且带 `data.usage` 的事件；没有 usage 的消息（例如中断前未上报）不计。
- 带 `interrupted: true` 的消息照常计入——它确实消耗了 token。
- 同一 `seq` 在一次读取内只计一次（防御性去重，正常日志不会有重复 seq）。
- 模型信息取自 `data.message.source`，仅当 `kind === 'model'` 时取 `provider`/`model`；缺失时统一记为 `'unknown'`。
- 单条 token 数：`usage.totalTokens`，缺失时回退为 `inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens`。
- `inputTokens` / `outputTokens` / `cacheTokens` 单独保留，供页面显示拆分；`cacheTokens = cacheReadTokens + cacheWriteTokens`，因此有 `tokens = inputTokens + outputTokens + cacheTokens`（与供应商 `totalTokens` 口径一致，已在真实日志上验证）。

### `periodStarts(now) -> { today, weekStart, monthStart }`

本地日键形式的三个周期起点：

- `today`：当天。
- `weekStart`：本周周一（`getDay()` 中周日为 0，先移位成周一=0 再回退）。
- `monthStart`：本月 1 日。

### `buildOverview({ sessions, now, timezone, includeProviders, coverage, refresh }) -> object`

把缓存条目（`sessions` 是 `{ entries: Entry[] }` 的可迭代对象）组装成 `GET /statistic/api/overview` 的冻结契约：

| 字段 | 含义 |
| --- | --- |
| `ok` | 恒为 `true`；错误响应由 `lib/api.js` 生成。 |
| `generatedAt` | 本次组装的时刻（epoch 毫秒）。 |
| `timezone` | 入参，缺失时取进程时区。 |
| `today` / `weekStart` / `monthStart` | 见 `periodStarts`。 |
| `scope.providers` | 本次统计实际计入的 provider 列表（排序后）；空数组表示“计入全部 provider”。 |
| `firstDay` | 最早的有用量（`tokens > 0`）的日键；完全没有用量时为 `null`。 |
| `days` | 按日期升序排列的 `{ date, tokens, requests }`；只有出现过的日期才在列表中（含 `tokens === 0` 但有请求的日期）。 |
| `totals.<period>` | `{ tokens, inputTokens, outputTokens, cacheTokens, requests }`，period ∈ `all/month/week/today`。 |
| `models.<period>` | 按 (provider, model) 折叠的 `{ provider, model, tokens, inputTokens, outputTokens, cacheTokens, requests }` 数组。 |
| `coverage` | `{ sessions, scanned, failed, scanning }`，由 store 传入。 |
| `refresh` | `{ startedAt, finishedAt, fullScans }`，由 store 传入。 |

provider 过滤：`includeProviders` 为字符串数组时只统计其中的 provider；`undefined` 或空数组表示不过滤（见下方“provider 范围”）。被过滤掉的条目不会进入 `days`、`totals`、`models` 中的任何一个。

周期归属判定：消息的日键与周期起点做字符串比较（`YYYY-MM-DD` 天然可比），`day >= start` 即属于该周期；`all` 不过滤。

排序：`days` 升序；`models` 按 `tokens` 降序，其次 `requests` 降序，再次 `provider`、`model` 的 `localeCompare`，保证相同用量时输出稳定。

## provider 范围

插件默认只统计 **DeepSeek 账号** 的用量：`index.js` 的 `normalizeConfig` 把 `includeProviders` 归一化为 `['deepseek-account']`，store 再把它传给 `buildOverview`。因此 `deeproute`、`deeproute-office` 等第三方路由的 token 不会计入任何数字，`models` 里也不会出现它们。

- 想额外统计别的 provider：在配置里列出 id，例如 `includeProviders: ['deepseek-account', 'my-gateway']`。
- 想恢复“全部 provider”：显式配置空数组 `includeProviders: []`（未传值仍是默认的 DeepSeek 账号）。

## 已知口径说明

- `tokens` 使用供应商上报的 `totalTokens`，它**包含** cache read / cache write；这与 DSH 自己的用量口径一致，但不等于“仅新增输入 + 输出”。
- `requests` 是带 usage 的 `assistant/message` 条数，即一次模型调用；页面按此把它显示为“模型调用”，它不等于用户回合数。
- 重试场景中仅失败尝试（`assistant/attempt.stream` 内嵌 usage）不计入，因为契约只统计 `assistant/message.usage`。
- 分叉（fork / seeded）会话的子日志可能包含继承的父事件前缀；此时父会话用量会被再计一次。当前 profile 没有 seeded 会话，且 DSH 自身的 `tokenUsage` 投影同样折叠继承前缀，故未做特殊处理。若将来需要“每条历史只计一次”，改动点在 `lib/usage-store.js` 的 `handle.read(handle.inheritedEventCount)`。
