# 测试

## 运行

```sh
npm test          # 等价于 node --test test/*.test.js
node --check index.js lib/*.js client.js   # 语法检查（无构建步骤）
```

单测只覆盖 `lib/aggregate.js`：它是纯函数模块，因此测试不需要 DSH 运行时、不需要会话日志、不发网络请求。测试使用显式本地日期（`new Date(2026, 11, 1)` 形式）构造时间，所以在任意时区下结果一致。

## `test/aggregate.test.js` 的 18 个用例

| 用例 | 覆盖点 |
| --- | --- |
| tokens fall back to the component sum when totalTokens is absent | 缺 `totalTokens` 时按 input+output+cacheRead+cacheWrite 求和 |
| an exact totalTokens is authoritative over the component sum | 有 `totalTokens` 时以它为准 |
| usage-less assistant messages and every other event type are ignored | 无 usage 的消息与非 `assistant/message` 事件都不计 |
| interrupted assistant messages still count their usage | `interrupted: true` 仍计入 |
| a duplicated event seq is counted once | 同 seq 只计一次 |
| a usage-bearing message without a model source falls back to unknown | 缺模型来源时归入 `unknown` |
| localDayKey is a zero-padded local calendar date | 本地日键补零，非 UTC 切片 |
| weekStart is the Monday of the local week | 周一起始（覆盖周日/周一/周中） |
| days bucket separately across a year boundary and periods use >= | 跨年分桶；周期过滤为 `>=` |
| period filtering is inclusive at each period start | 周期起点当天计入 |
| models fold per provider and model, sorted by tokens descending | 分模型折叠与排序 |
| model entries for the same pair are folded into one row | 同 (provider, model) 合并 |
| firstDay is null when there is no usage, and zero-token days are kept | `firstDay` 为空语义；零 token 日仍保留 |
| the overview object keeps the frozen shape and passes coverage/refresh through | 契约字段形状与透传 |
| overview numbers stay integers for whole-token inputs | 整数输入不做静默取整 |
| includeProviders counts only the listed providers everywhere | provider 过滤同时作用于 totals / days / models，`scope` 回显范围 |
| no provider filter, or an empty one, counts every provider | 不传或空数组都统计全部 provider |
| the provider scope is reported sorted and deduplicated by the caller | `scope.providers` 排序稳定；非法 provider 计数为 0 |

## 回归清单（改动后手工执行）

1. `npm test` 全绿。
2. `node --check` 通过 `index.js`、`lib/*.js`、`client.js`。
3. 用桩 `sessionPersistence` 驱动 `createUsageStore` + `overview()`，核对总 token、分模型、日汇总三者自洽（本机真实日志对照见 `host/http-api.md` 的验证记录）。
4. 用桩 `req/res` 驱动 `registerApi` 的 handler，核对 `health` / `overview` / 404 / 405 与响应头。
5. 安装后通过 Inspect 确认 `sidebar.panellist` 与 `main` 中 `statistic` 占据者存在且 `active`。
6. 浏览器中打开一次页面（首次会经历骨架 → 数据），确认热力图、四行汇总、刷新按钮、暗色模式正常；无浏览器控制时需明确报告“渲染未由代理验证”。
7. 环形图闭环：段数 = 图例模型数，间隙数 = 模型数 − 1，起点/终点在 12 点方向严格相接；单模型时为整圈无间隙。两模型且占比悬殊（如 99.47% / 0.53%）时最容易暴露“12 点被多切出一道空白”的问题，改 `buildSlices` 后必须用这种数据复核。几何可脱离浏览器验证：`client.js` 里 `buildSlices` 是纯函数，把它的源码截出来配 `DONUT_CIRCUMFERENCE` 求值，检查 `首段 offset === 0`、`末段 offset + draw === 周长`、`间隙数 === 行数 − 1`。
