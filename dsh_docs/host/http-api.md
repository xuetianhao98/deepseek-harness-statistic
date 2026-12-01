# Host：HTTP 路由（`lib/api.js`）

`registerApi(ctx, { store, connection })` 用 `ctx.webServer.register({ kind: 'prefix', path: '/statistic/api', handler })` 挂载只读路由，并返回 disposer（由 `index.js` 放进 `ctx.effect` 托管）。

## 路由

| 路由 | 方法 | 行为 |
| --- | --- | --- |
| `/statistic/api/health` | GET / HEAD | `200 { "ok": true, "name": "deepseek-harness-statistic" }`，用于确认路由已挂载。 |
| `/statistic/api/overview` | GET / HEAD | 先 `await store.ensureFresh({ force })`，再返回 `store.overview()`；`force` 由 `?refresh=` 决定。响应字段见 `host/aggregate.md`：`scope.providers` 说明本次统计计入的 provider（默认仅 `deepseek-account`），每个周期与每个模型都带 `tokens / inputTokens / outputTokens / cacheTokens / requests`。 |
| 其它路径 | 任意 | `404 { ok: false, error: { code: 'STATISTIC_ERROR', message } }` |
| 非 GET/HEAD | — | `405`，错误体同上。 |

`?refresh=` 的判定：值存在且不是空串、`0`、`false` 时为强制刷新。

## 连接校验

handler 第一步调用 `connection.requestRejection({ headers: req.headers })`：

- `undefined` → 放行；
- `401` → 未认证（例如命令行直接 `curl`）；
- `403` → Host/Origin 不在信任列表。

被拒绝时返回同形状的错误体。浏览器页面发起的同源请求会带上 DSH 的会话 cookie，因此能通过校验；其它本机进程无法读取这些数据。

## 响应约定

- `Content-Type: application/json; charset=utf-8`，`Cache-Control: no-store`，显式 `Content-Length`。
- 成功体中的 `ok` 为 `true`；失败体统一为 `{ ok: false, error: { code, message } }`，`code` 固定 `STATISTIC_ERROR`。
- 未捕获异常 → `500`，并通过 `ctx.logger.warn` 记录（响应已发出时不再写第二遍）。

## 验证记录（2026-12-01）

- `GET /statistic/api/health` 从命令行访问返回 `401`（校验生效）；页面同源请求可正常获取。
- 用桩 `req/res` 直接驱动 handler：`health` 返回 200、`overview` 返回 200 且 `ensureFresh` 收到 `force: true`、未知路径 404、`POST` 405、disposer 生效后路由注销。
- 与本机真实日志的对照：store 输出与一份独立的原始扫描逐项一致（会话数、总 token、分模型 token、按日合计、当天合计全部相等；验证时约 8.7k 条带 usage 的 `assistant/message`、4 个模型、15 个有用量的日期）。脚本为临时校验用途，不随插件发布。
