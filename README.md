# deepseek-harness-statistic

A DeepSeek Harness plugin that shows your token usage as a Git-style daily heatmap, with all-time, monthly, weekly, and today totals plus a per-model breakdown.

- **Sidebar entry**: a small blue heatmap glyph in the left column opens the usage page in the centre panel.
- **Heatmap**: a rolling window of the last 120 days (17–18 Monday-first week columns, 24px cells), one cell per day, white → deep blue as daily usage grows; the section states the range and the timezone the days are bucketed in.
- **Period summary**: below the heatmap, blue tabs switch between all time, this month, this week, and today; only the selected period is shown, with its total tokens, the input / output / cache split on its own small light-blue lines, the number of model calls, and a donut chart of the per-model share (with a matching legend).

## Where the numbers come from

The plugin reads the `usage` reported on every `assistant/message` event in your own DSH session logs (`$DSH_HOME/sessions`), through the Host's `sessionPersistence` service. A day's total is the sum of `totalTokens` (falling back to input + output + cache read + cache write) of the assistant messages recorded that day in the Host's local timezone. The rows also show the input, output, and cache parts, which always add up to the total. A "model call" is one assistant message with usage — DSH's own step, not a user turn. Nothing is uploaded: the page talks only to the plugin's own localhost route.

Because the source is the committed session log, a turn that is still streaming appears once its log has been flushed. The page polls every 30 seconds and the Host re-reads only sessions whose log revision changed.

Only usage billed to the **DeepSeek account** (`deepseek-account`) is counted by default; tokens spent on third-party routes such as `deeproute` are left out of every number and from the per-model list. The page states the active scope under its title.

## Configuration

Set these in the plugin's row in `cordis.patch.yml` (the defaults are used otherwise):

```yaml
- id: deepseek-harness-statistic
  name: 'deepseek-harness-statistic'
  config:
    refreshSeconds: 60     # background rescan interval, 10..3600
    scanConcurrency: 4     # session logs read in parallel, 1..16
    warmupDelayMs: 1500    # delay before the first background scan
    includeProviders:      # providers counted in every total; [] counts all
      - deepseek-account
```

## Install

Install the package directory as a local bundle from DSH: **Plugins** → **Add plugin** → select this directory, or use the plugin manager's `install_bundle` with the absolute package path. The bundle patch inserts the Host row and the client half registers itself in the sidebar.

## Development

```sh
npm test        # node --test test/*.test.js  (pure aggregation tests)
```

- `index.js` — Host entry: config, usage store, HTTP route, refresh timers.
- `lib/aggregate.js` — pure folding of session events into the overview JSON.
- `lib/usage-store.js` — incremental per-session cache over `sessionPersistence`.
- `lib/api.js` — `GET /statistic/api/overview` and `/statistic/api/health`.
- `client.js` — browser half: sidebar entry, heatmap page, summary rows.

Project documentation for agents lives in [`dsh_docs/`](dsh_docs/OVERVIEW.md).
