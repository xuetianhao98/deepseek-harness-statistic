# Host：增量缓存（`lib/usage-store.js`）

`createUsageStore({ sessionPersistence, config, logger })` 负责把 `sessionPersistence` 的会话日志变成 `lib/aggregate.js` 需要的条目，并保证重复请求不会反复解压全部日志。

## 缓存结构

```js
cache: Map<sessionId, { revision, eventCount, entries: Entry[] }>
dirty: Set<sessionId>        // 由 session/event 标记
```

缓存保留**所有** provider 的条目，provider 过滤发生在组装 overview 时（`config.includeProviders` 透传给 `buildOverview`）。这样改配置只需重新组装、不必重扫日志；代价是缓存里存着未被统计的条目，内存占用可忽略。

`revision` 与 `eventCount` 都来自 `sessionPersistence.list()` 的 `SessionPersistenceSnapshot`。判断“未变化”的条件是 **两者都相等**（JSONL 后端常常不提供 `eventCount`，此时两侧都是 `undefined`，即退化为只比较 `revision`）。

## 导出接口

| 方法 | 作用 |
| --- | --- |
| `ensureFresh({ force })` | 执行一次扫描并返回同一个 promise；多个并发调用者共享同一趟扫描。`force: true` 的调用者若碰上正在跑的软扫描，会先等它结束再发起自己的强制扫描。 |
| `overview()` | 同步返回当前缓存的 overview（不扫描），`coverage.scanning` 反映是否有扫描在跑。 |
| `noteSessionEvent(sessionId)` | 标记某会话需要重读，即使元数据没变。 |
| `dispose()` | 停止后续扫描并清空缓存。 |

## 一次扫描做什么

1. `sessionPersistence.list()` 只读元数据（不解压日志）。
2. `formatStatus` 不是 `'current'` 的会话：删除其缓存条目并计入 `coverage.failed`（迁移未完成的日志无法安全解码）。
3. 其余会话：`force`、`dirty` 或 `revision`/`eventCount` 变化才读取；否则直接跳过。
4. 读取通过 `open(id, 'read')` + `handle.read()` + `close()`（`close` 在 `finally` 中，关闭失败只告警）。`read()` 总是解码整份日志，`offset/length` 只裁剪返回值，因此不做“读尾巴”的优化。
5. 读取失败：删除该会话缓存、`coverage.failed++`、`logger.warn` 记录，**不中断**整趟扫描。
6. 并发：最多 `config.scanConcurrency` 个读取同时进行（默认 4，上限 16）。
7. 收尾：把已经不出现在 `list()` 里的会话从缓存中删除。

## 刷新触发（在 `index.js` 中装配）

- **预热**：插件激活后 `warmupDelayMs`（默认 1500ms）执行一次扫描，避免页面首次打开时才冷启动。
- **周期刷新**：`refreshSeconds`（默认 60s）间隔扫描；没有变化时只做 `list()`，成本很低。
- **实时刷新**：`ctx.on('session/event', ...)` 看到 `assistant/message` 时标记该会话为 dirty，并在 2000ms 防抖后刷新一次（同一时间窗口内多次追加只刷一次）。
- **按需刷新**：`GET /statistic/api/overview?refresh=1` 会强制整趟重读（用于页面“刷新”按钮）。

## 性能事实（本机 2026-12-01 实测）

- 约 100+ 个会话、约 60MB 压缩日志、约 8.7k 条带 usage 的 `assistant/message`（随使用持续增长；数字仅用于说明量级）。
- 冷启动全量解码 + 解析约 1–2 秒；之后每趟扫描只做元数据比较（毫秒级）。
- 缓存只在内存中，进程重启后需要重新预热；这里刻意不做磁盘缓存，避免多一份可能与日志不一致的状态。

## 注意事项

- 会话日志是唯一事实来源，因此“正在流式输出、尚未写入日志”的回合不会出现在数字里；日志提交后（通常一个 turn 结束）下一次刷新即计入。
- `coverage.failed` 只统计最近一趟扫描里失败/跳过的会话数；`coverage.scanned` 是当前有缓存的会话数。
- `refresh.fullScans` 是**已完成的扫描趟数**（包含只读元数据的趟数），不是“全量重读次数”。
