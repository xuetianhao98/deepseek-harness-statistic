/**
 * Token usage — browser half.
 *
 * Registers the sidebar entry (`sidebar.panellist`, id `statistic`) and the
 * page it opens (`main`, same key). The page polls the Host's frozen JSON
 * snapshot (`GET /statistic/api/overview`) and renders a Git-style daily
 * heatmap of the last 120 days plus the tabbed period totals with a per-model
 * donut chart.
 *
 * All visible copy comes from the `deepseekHarnessStatistic` locale namespace;
 * only the heatmap data palette uses literal colors, declared as light/dark
 * pairs through `ctx.theme.overrideTokens`.
 */
window.__ModuleLoader__.load({
  id: 'deepseek-harness-statistic',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useMemo, useRef, useState, useSyncExternalStore } = React;

    // ---- Constants --------------------------------------------------------

    const NS = 'deepseekHarnessStatistic';
    const PANEL_ID = 'statistic';
    const API_PATH = '/statistic/api/overview';
    const POLL_MS = 30000;
    const STALE_MS = POLL_MS * 3;

    // Heatmap geometry: a rolling window of the last 120 days, laid out as
    // Monday-first week columns. The CSS below interpolates these values, so
    // the grid, the gutters and the tooltip math cannot drift apart.
    const HEAT_DAYS = 120;
    const ROWS = 7;
    const CELL_SIZE = 24;
    const CELL_GAP = 6;
    const CELL_RADIUS = 4;
    const HEAT_GUTTER = 34;
    const CELL_STRIDE = CELL_SIZE + CELL_GAP;
    // Keep month labels at least three columns apart so they never touch.
    const MONTH_LABEL_MIN_GAP = 3;
    // Rows Mon/Wed/Fri carry a weekday label; the other rows stay empty.
    const WEEKDAY_KEYS = ['weekday.mon', null, 'weekday.wed', null, 'weekday.fri', null, null];
    // Past this fraction of the grid width the tooltip opens leftwards so it
    // never widens the scroll container.
    const TOOLTIP_FLIP_AT = 0.55;

    // Period donut: one ring, 6-step blue ramp, 3px gaps handled in the dash math.
    const DONUT_SIZE = 132;
    const DONUT_STROKE = 16;
    const DONUT_RADIUS = (DONUT_SIZE - DONUT_STROKE) / 2;
    const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;
    const SLICE_COUNT = 6;

    // Period rows, in display order. `startKey` points at the snapshot field
    // that holds the period's first day (Today has none: it is one day).
    const PERIODS = [
      { id: 'all', labelKey: 'period.all', startKey: 'firstDay' },
      { id: 'month', labelKey: 'period.month', startKey: 'monthStart' },
      { id: 'week', labelKey: 'period.week', startKey: 'weekStart' },
      { id: 'today', labelKey: 'period.today', startKey: null },
    ];

    // DeepSeek blue-white heat scale. The only literal colors in this file:
    // they are data, not chrome, and the Host theme cannot supply them.
    const THEME_SOURCE = 'deepseek-harness-statistic';
    const HEAT_TOKENS = {
      '--dhs-heat-0': { light: '#e9edf3', dark: '#23252a' },
      '--dhs-heat-1': { light: '#dbe7ff', dark: '#17325e' },
      '--dhs-heat-2': { light: '#a8c7ff', dark: '#1d4ed8' },
      '--dhs-heat-3': { light: '#4d86f7', dark: '#4f8cf7' },
      '--dhs-heat-4': { light: '#1d4ed8', dark: '#a9c8ff' },
    };
    // Donut slices: one blue ramp, largest slice first. Deep-to-light in the
    // light theme, light-to-deep in the dark theme so the biggest slice is
    // always the most prominent.
    const SLICE_TOKENS = {
      '--dhs-slice-0': { light: '#1d4ed8', dark: '#a9c8ff' },
      '--dhs-slice-1': { light: '#2f6bf0', dark: '#93b8ff' },
      '--dhs-slice-2': { light: '#4d86f7', dark: '#7da7ff' },
      '--dhs-slice-3': { light: '#74a3f9', dark: '#6894f7' },
      '--dhs-slice-4': { light: '#9dbdfb', dark: '#5481e8' },
      '--dhs-slice-5': { light: '#c2d6fd', dark: '#456fd6' },
    };

    // Sidebar glyph: the plugin artwork repeated on a 36-unit grid, painted
    // with currentColor so it follows the sidebar's active/inactive tone.
    const GLYPH = { columns: 5, rows: 4, size: 4.8, step: 6.5, x: 2.6, y: 5.85 };
    const GLYPH_LEVELS = [
      1, 1, 2, 2, 3,
      2, 3, 3, 4, 4,
      1, 2, 2, 3, 4,
      1, 1, 2, 3, 4,
    ];
    const GLYPH_OPACITY = [0.28, 0.46, 0.68, 0.92];

    // ---- Dictionaries -----------------------------------------------------

    const ZH = {
      'panel.title': 'Token 用量',
      'page.title': 'Token 用量',
      'page.subtitle': '数据来自本机各会话的日志，只统计已经写入日志的 token 用量。',
      'page.note': '页面每 30 秒读取一次快照；点「刷新」会重新扫描本机会话日志。',
      'action.refresh': '刷新',
      'action.refreshing': '刷新中…',
      'action.retry': '重试',
      'updated.justNow': '刚刚更新',
      'updated.seconds': '{n} 秒前更新',
      'updated.minutes': '{n} 分钟前更新',
      'updated.clock': '更新于 {time}',
      'updated.detail': '更新于 {time}（{timezone}）',
      'meta.scope': '仅统计 {providers} 的用量',
      'meta.sessions': '已统计 {n} 个会话',
      'meta.failed': '{n} 个会话读取失败',
      'meta.scanning': '正在扫描会话日志…',
      'state.loading': '加载中…',
      'state.stale': '数据已过期（{seconds} 秒未更新）',
      'state.staleMinutes': '数据已过期（{minutes} 分钟未更新）',
      'state.firstScan': '正在读取本机会话日志，首次打开可能需要几秒…',
      'error.title': '无法读取用量数据',
      'error.message': '{message}',
      'heatmap.title': '每日用量',
      'heatmap.meta': '近 {days} 天 · 周一为首日 · {timezone}',
      'heatmap.aria': '最近 {days} 天的每日 token 用量热力图',
      'heatmap.summary': '最近 {days} 天内有 {active} 天有用量，单日最高 {max} tokens，合计 {total} tokens。',
      'heatmap.tooltip': '{date} · {tokens} {unit} · {calls} 次模型调用',
      'heatmap.empty': '还没有会话日志，暂时没有可展示的用量。',
      'summary.title': '周期汇总',
      'summary.tabsAria': '选择统计周期',
      'summary.donutAria': '本周期分模型用量占比，共 {n} 个模型',
      'summary.empty': '暂无用量',
      'summary.since': '自 {date}',
      'stats.input': '输入',
      'stats.output': '输出',
      'stats.cache': '缓存',
      'summary.requests': '{n} 次模型调用',
      'summary.share': '{percent}%',
      'unit.tokens': 'tokens',
      'period.all': '全周期',
      'period.month': '本月',
      'period.week': '本周',
      'period.today': '当天',
      'weekday.mon': '周一',
      'weekday.wed': '周三',
      'weekday.fri': '周五',
      'month.1': '1月',
      'month.2': '2月',
      'month.3': '3月',
      'month.4': '4月',
      'month.5': '5月',
      'month.6': '6月',
      'month.7': '7月',
      'month.8': '8月',
      'month.9': '9月',
      'month.10': '10月',
      'month.11': '11月',
      'month.12': '12月',
    };

    const EN = {
      'panel.title': 'Token usage',
      'page.title': 'Token usage',
      'page.subtitle': 'Numbers come from this machine\'s session logs; only usage already written to a log is counted.',
      'page.note': 'The page reads a snapshot every 30 seconds; Refresh rescans the local session logs.',
      'action.refresh': 'Refresh',
      'action.refreshing': 'Refreshing…',
      'action.retry': 'Retry',
      'updated.justNow': 'Updated just now',
      'updated.seconds': 'Updated {n}s ago',
      'updated.minutes': 'Updated {n}m ago',
      'updated.clock': 'Updated {time}',
      'updated.detail': 'Updated {time} ({timezone})',
      'meta.scope': 'Counting {providers} only',
      'meta.sessions': '{n} sessions counted',
      'meta.failed': '{n} sessions could not be read',
      'meta.scanning': 'Scanning session logs…',
      'state.loading': 'Loading…',
      'state.stale': 'Data is stale ({seconds}s without an update)',
      'state.staleMinutes': 'Data is stale ({minutes} min without an update)',
      'state.firstScan': 'Reading this machine\'s session logs; the first open can take a few seconds…',
      'error.title': 'Usage data unavailable',
      'error.message': '{message}',
      'heatmap.title': 'Daily usage',
      'heatmap.meta': 'Last {days} days · weeks start Monday · {timezone}',
      'heatmap.aria': 'Daily token usage for the last {days} days',
      'heatmap.summary': '{active} days with usage in the last {days} days; busiest day {max} tokens; {total} tokens in total.',
      'heatmap.tooltip': '{date} · {tokens} {unit} · {calls} model calls',
      'heatmap.empty': 'No session logs yet, so there is no usage to show.',
      'summary.title': 'Period totals',
      'summary.tabsAria': 'Choose a period',
      'summary.donutAria': 'Per-model share of this period, {n} models',
      'summary.empty': 'No usage yet',
      'summary.since': 'since {date}',
      'stats.input': 'Input',
      'stats.output': 'Output',
      'stats.cache': 'Cached',
      'summary.requests': '{n} model calls',
      'summary.share': '{percent}%',
      'unit.tokens': 'tokens',
      'period.all': 'All time',
      'period.month': 'This month',
      'period.week': 'This week',
      'period.today': 'Today',
      'weekday.mon': 'Mon',
      'weekday.wed': 'Wed',
      'weekday.fri': 'Fri',
      'month.1': 'Jan',
      'month.2': 'Feb',
      'month.3': 'Mar',
      'month.4': 'Apr',
      'month.5': 'May',
      'month.6': 'Jun',
      'month.7': 'Jul',
      'month.8': 'Aug',
      'month.9': 'Sep',
      'month.10': 'Oct',
      'month.11': 'Nov',
      'month.12': 'Dec',
    };

    // ---- Styles -----------------------------------------------------------

    const CSS = `
.dhs-page { height: 100%; overflow: auto; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 1.5; }
.dhs-page, .dhs-page *, .dhs-page *::before, .dhs-page *::after { box-sizing: border-box; }
.dhs-inner { max-width: 1040px; margin: 0 auto; padding: calc(28px + var(--dsh-frame-top-clearance, 0px)) clamp(20px, 4vw, 48px) 56px; }

.dhs-header { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 14px; }
.dhs-header-text { min-width: 0; }
.dhs-title { margin: 0; font-size: 20px; line-height: 28px; font-weight: 600; letter-spacing: -0.01em; }
.dhs-subtitle { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dhs-updated { margin: 4px 0 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; font-variant-numeric: tabular-nums; }
.dhs-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }

.dhs-btn { display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
.dhs-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dhs-btn:disabled { opacity: 0.55; cursor: default; }
@media (hover: hover) { .dhs-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); } }

.dhs-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin-bottom: 22px; color: var(--dsw-alias-label-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
.dhs-meta-warn { color: var(--dsw-alias-state-error-primary); }

.dhs-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 16px; padding: 10px 14px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); color: var(--dsw-alias-label-primary); font-size: 13px; }
.dhs-banner-body { min-width: 0; }
.dhs-banner-title { font-weight: 500; }
.dhs-banner-message { color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dhs-banner .dhs-btn { margin-left: auto; }
.dhs-banner-stale { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); }

.dhs-skeleton { display: flex; flex-direction: column; gap: 12px; margin-top: 8px; }
.dhs-skeleton-block { border-radius: 12px; background: var(--dsw-alias-bg-skeleton, var(--dsw-alias-bg-layer-2)); }
.dhs-skeleton-block:nth-child(1) { height: 96px; }
.dhs-skeleton-block:nth-child(2) { height: 120px; }
.dhs-skeleton-block:nth-child(3) { height: 88px; }
.dhs-skeleton-caption { margin: 4px 0 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; }

.dhs-section { margin-top: 28px; }
.dhs-section-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px 16px; margin-bottom: 12px; }
.dhs-section-title { margin: 0; font-size: 15px; line-height: 24px; font-weight: 600; }
.dhs-section-meta { margin: 4px 0 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; font-variant-numeric: tabular-nums; }

.dhs-heat-scroll { overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; padding-bottom: 2px; --dhs-gutter: ${HEAT_GUTTER}px; }
.dhs-heat-body { width: max-content; }
.dhs-month-row { display: flex; gap: ${CELL_GAP}px; height: 16px; margin-bottom: 6px; }
.dhs-month-track { position: relative; flex: none; height: 16px; }
.dhs-month { position: absolute; top: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 16px; white-space: nowrap; }
.dhs-heat-row { display: flex; align-items: flex-start; gap: ${CELL_GAP}px; }
/* Both gutters stay pinned while the grid scrolls sideways, so the weekday
   labels never disappear on a narrow window. */
.dhs-gutter-spacer { position: sticky; left: 0; z-index: 1; flex: none; width: var(--dhs-gutter); background: var(--dsw-alias-bg-base); }
.dhs-gutter { position: sticky; left: 0; z-index: 1; display: flex; flex: none; flex-direction: column; gap: ${CELL_GAP}px; width: var(--dhs-gutter); background: var(--dsw-alias-bg-base); }
.dhs-weekday { height: ${CELL_SIZE}px; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: ${CELL_SIZE}px; text-align: right; white-space: nowrap; }
.dhs-cells-wrap { position: relative; flex: none; }
.dhs-cols { display: flex; gap: ${CELL_GAP}px; }
.dhs-col { display: flex; flex-direction: column; gap: ${CELL_GAP}px; }
/* An empty day still has to read as a day: the inset ring keeps the grid
   visible when most cells carry no usage. */
.dhs-cell { width: ${CELL_SIZE}px; height: ${CELL_SIZE}px; border-radius: ${CELL_RADIUS}px; box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l2); }
.dhs-cell:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dhs-heat-scroll:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 4px; border-radius: 8px; }
.dhs-cell-outside { background: transparent; box-shadow: none; }
.dhs-cell-0 { background: var(--dhs-heat-0, #e9edf3); }
.dhs-cell-1 { background: var(--dhs-heat-1, #dbe7ff); }
.dhs-cell-2 { background: var(--dhs-heat-2, #a8c7ff); }
.dhs-cell-3 { background: var(--dhs-heat-3, #4d86f7); }
.dhs-cell-4 { background: var(--dhs-heat-4, #1d4ed8); }
body[data-ds-dark-theme] .dhs-cell-0 { background: var(--dhs-heat-0, #23252a); }
body[data-ds-dark-theme] .dhs-cell-1 { background: var(--dhs-heat-1, #17325e); }
body[data-ds-dark-theme] .dhs-cell-2 { background: var(--dhs-heat-2, #1d4ed8); }
body[data-ds-dark-theme] .dhs-cell-3 { background: var(--dhs-heat-3, #4f8cf7); }
body[data-ds-dark-theme] .dhs-cell-4 { background: var(--dhs-heat-4, #a9c8ff); }

.dhs-tooltip { position: absolute; z-index: 2; padding: 5px 9px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-tooltip-bg, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-tooltip-label, var(--dsw-alias-label-primary)); box-shadow: var(--dsw-elevation-soft, none); font-size: 12px; line-height: 16px; white-space: nowrap; pointer-events: none; font-variant-numeric: tabular-nums; }

.dhs-tabs { display: flex; flex-wrap: wrap; gap: 2px; margin: 0 0 16px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.dhs-tab { position: relative; height: 32px; padding: 0 12px; border: 0; border-radius: 8px 8px 0 0; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
.dhs-tab:hover:not([aria-selected='true']) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dhs-tab:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dhs-tab[aria-selected='true'] { color: var(--dhs-heat-4, #1d4ed8); font-weight: 500; }
.dhs-tab[aria-selected='true']::after { content: ''; position: absolute; left: 10px; right: 10px; bottom: -1px; height: 2px; border-radius: 2px; background: var(--dhs-heat-4, #1d4ed8); }
body[data-ds-dark-theme] .dhs-tab[aria-selected='true'] { color: var(--dhs-heat-4, #a9c8ff); }
body[data-ds-dark-theme] .dhs-tab[aria-selected='true']::after { background: var(--dhs-heat-4, #a9c8ff); }

.dhs-panel { display: grid; grid-template-columns: 300px minmax(0, 1fr); align-items: start; gap: 20px 32px; }
.dhs-slices-empty { margin: 0; color: var(--dsw-alias-label-tertiary); font-size: 13px; }
.dhs-stats { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
/* The digit count and the "since" line differ per period; the reserved column
   plus top-aligned row keeps the donut in exactly the same place. */
.dhs-stats-total { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; min-width: 0; min-height: 30px; }
.dhs-stats-number { color: var(--dhs-heat-4, #1d4ed8); font-size: 24px; line-height: 30px; font-weight: 600; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
body[data-ds-dark-theme] .dhs-stats-number { color: var(--dhs-heat-4, #a9c8ff); }
.dhs-stats-unit { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
.dhs-stats-since { color: var(--dsw-alias-label-tertiary); font-size: 12px; font-variant-numeric: tabular-nums; }
.dhs-breakdown { display: grid; grid-template-columns: auto auto; justify-content: start; align-items: baseline; gap: 2px 14px; margin: 0; padding: 0; }
.dhs-breakdown-label { margin: 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; }
.dhs-breakdown-value { margin: 0; color: var(--dhs-heat-3, #4d86f7); font-size: 13px; font-variant-numeric: tabular-nums; }
body[data-ds-dark-theme] .dhs-breakdown-value { color: var(--dhs-heat-3, #4f8cf7); }
.dhs-stats-meta { display: flex; flex-wrap: wrap; gap: 2px 12px; margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
.dhs-stats-meta span { white-space: nowrap; }

.dhs-donut-area { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-start; gap: 14px 18px; min-width: 0; }
.dhs-donut { display: block; flex: none; }
.dhs-donut-seg { stroke: var(--dhs-slice, #1d4ed8); transition: opacity 120ms ease; }
.dhs-donut-seg:hover { opacity: 0.8; }
.dhs-slices { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; min-width: 0; }
.dhs-slice { display: flex; align-items: baseline; gap: 8px; min-width: 0; font-size: 12px; }
.dhs-slice-dot { flex: none; width: 8px; height: 8px; border-radius: 2px; background: var(--dhs-slice, #1d4ed8); }
.dhs-slice-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dhs-slice-count { color: var(--dhs-heat-4, #1d4ed8); font-variant-numeric: tabular-nums; }
body[data-ds-dark-theme] .dhs-slice-count { color: var(--dhs-heat-4, #a9c8ff); }
.dhs-slice-share { color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }

/* Six-step blue ramp for donut slices; the fallbacks keep both themes readable
   when the theme service is unavailable. */
.dhs-slice-0 { --dhs-slice: var(--dhs-slice-0, #1d4ed8); }
.dhs-slice-1 { --dhs-slice: var(--dhs-slice-1, #2f6bf0); }
.dhs-slice-2 { --dhs-slice: var(--dhs-slice-2, #4d86f7); }
.dhs-slice-3 { --dhs-slice: var(--dhs-slice-3, #74a3f9); }
.dhs-slice-4 { --dhs-slice: var(--dhs-slice-4, #9dbdfb); }
.dhs-slice-5 { --dhs-slice: var(--dhs-slice-5, #c2d6fd); }
body[data-ds-dark-theme] .dhs-slice-0 { --dhs-slice: var(--dhs-slice-0, #a9c8ff); }
body[data-ds-dark-theme] .dhs-slice-1 { --dhs-slice: var(--dhs-slice-1, #93b8ff); }
body[data-ds-dark-theme] .dhs-slice-2 { --dhs-slice: var(--dhs-slice-2, #7da7ff); }
body[data-ds-dark-theme] .dhs-slice-3 { --dhs-slice: var(--dhs-slice-3, #6894f7); }
body[data-ds-dark-theme] .dhs-slice-4 { --dhs-slice: var(--dhs-slice-4, #5481e8); }
body[data-ds-dark-theme] .dhs-slice-5 { --dhs-slice: var(--dhs-slice-5, #456fd6); }

.dhs-empty { margin: 0; padding: 20px 0; color: var(--dsw-alias-label-tertiary); font-size: 13px; }
.dhs-note { margin: 28px 0 0; color: var(--dsw-alias-label-tertiary); font-size: 12px; }
.dhs-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }

@media (max-width: 720px) {
  .dhs-panel { grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
  .dhs-donut-area { justify-content: flex-start; }
}
@media (max-width: 640px) {
  .dhs-inner { padding-inline: 16px; }
}
`;

    // ---- Formatters -------------------------------------------------------

    let numberFormat = null;

    function fmtNumber(value) {
      if (numberFormat === null) numberFormat = new Intl.NumberFormat();
      const number = Number(value);
      return numberFormat.format(Number.isFinite(number) ? number : 0);
    }

    function fmtClock(ms) {
      if (!Number.isFinite(ms)) return '—';
      return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    function fmtDateTime(ms) {
      if (!Number.isFinite(ms)) return '—';
      return new Date(ms).toLocaleString([], {
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      });
    }

    // Share of a row total, as a plain number string (the % sign is localized).
    function sharePercent(part, total) {
      if (!(total > 0) || !(part > 0)) return '0';
      const percent = (part / total) * 100;
      if (percent >= 10) return String(Math.round(percent));
      return Math.max(0.1, Math.round(percent * 10) / 10).toFixed(1);
    }

    function toMessage(error) {
      if (error instanceof Error && error.message) return error.message;
      return String(error);
    }

    // ---- Local calendar helpers ------------------------------------------
    // Snapshot dates are local YYYY-MM-DD strings. Parse them as local dates
    // and never build them with `new Date('2026-12-01')`, which is UTC.

    function parseDay(text) {
      if (typeof text !== 'string') return null;
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
      if (!match) return null;
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const date = new Date(year, month - 1, day);
      if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
        return null;
      }
      return date;
    }

    function dayKey(date) {
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    function addDays(date, count) {
      return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
    }

    // Monday = 0 … Sunday = 6, independent of the locale's week start.
    function weekdayIndex(date) {
      return (date.getDay() + 6) % 7;
    }

    // 0 tokens → level 0; otherwise 1…4 by the square root of the share of
    // the visible maximum, so a few huge days do not flatten the rest.
    function heatLevel(tokens, max) {
      if (!(tokens > 0) || !(max > 0)) return 0;
      return Math.min(4, Math.max(1, Math.ceil(4 * Math.sqrt(tokens / max))));
    }

    // ---- Calendar model ---------------------------------------------------

    /**
     * Build the 53 Monday-first week columns ending with the week of
     * `snapshot.today`. Returns `columns`, month labels, the visible max and a
     * few aggregates used by the visually hidden summary.
     */
    function buildCalendar(today, days) {
      const byDate = new Map();
      for (const day of days) {
        if (day && typeof day.date === 'string') byDate.set(day.date, day);
      }

      // The window is today and the 29 days before it; both ends fall inside
      // partial weeks, and those outside days are drawn as blank placeholders.
      const windowStart = addDays(today, -(HEAT_DAYS - 1));
      const firstMonday = addDays(windowStart, -weekdayIndex(windowStart));
      const currentMonday = addDays(today, -weekdayIndex(today));
      const windowStartTime = windowStart.getTime();
      const todayTime = today.getTime();
      let weekCount = 0;
      for (let monday = firstMonday; monday.getTime() <= currentMonday.getTime(); monday = addDays(monday, 7)) {
        weekCount += 1;
      }

      const columns = [];
      const months = [];
      let lastLabelColumn = -MONTH_LABEL_MIN_GAP;
      let max = 0;
      let active = 0;
      let total = 0;
      const activeKeys = [];

      for (let col = 0; col < weekCount; col += 1) {
        const monday = addDays(firstMonday, col * 7);
        const cells = [];
        let monthLabel = null;

        for (let row = 0; row < ROWS; row += 1) {
          const date = addDays(monday, row);
          const key = dayKey(date);
          const time = date.getTime();
          const outside = time < windowStartTime || time > todayTime;
          const entry = outside ? null : byDate.get(key);
          const tokens = entry && Number.isFinite(entry.tokens) ? entry.tokens : 0;
          const requests = entry && Number.isFinite(entry.requests) ? entry.requests : 0;

          if (!outside) {
            if (tokens > max) max = tokens;
            total += tokens;
            if (tokens > 0) active += 1;
            if (tokens > 0 || requests > 0) activeKeys.push(key);
          }
          // Only a month boundary inside the window is worth a label.
          if (!outside && date.getDate() === 1) monthLabel = date.getMonth();

          cells.push({ key, tokens, requests, outside, level: 0 });
        }

        if (monthLabel !== null && col - lastLabelColumn >= MONTH_LABEL_MIN_GAP) {
          months.push({ col, month: monthLabel });
          lastLabelColumn = col;
        }

        columns.push({ key: dayKey(monday), cells });
      }

      for (const column of columns) {
        for (const cell of column.cells) cell.level = heatLevel(cell.tokens, max);
      }

      return { columns, months, max, active, total, activeKeys };
    }

    // ---- Snapshot feed ----------------------------------------------------

    /**
     * One module-level feed: an in-flight-guarded fetch plus a poll that only
     * runs while a page is mounted and only while the document is visible.
     */
    function createFeed(path) {
      let state = { snapshot: null, loading: true, refreshing: false, error: null };
      const listeners = new Set();
      let subscribers = 0;
      let timer = null;
      let controller = null;
      let queuedForce = false;

      function publish(next) {
        state = next;
        for (const listener of listeners) listener();
      }

      function onVisibilityChange() {
        if (!document.hidden) void refresh(false);
      }

      async function refresh(force) {
        if (controller !== null) {
          // A manual click during a poll must still cause a forced read.
          if (force) queuedForce = true;
          return;
        }
        const abort = new AbortController();
        controller = abort;
        if (force) publish({ ...state, refreshing: true });

        try {
          const response = await fetch(force ? `${path}?refresh=1` : path, {
            cache: 'no-store',
            headers: { Accept: 'application/json' },
            signal: abort.signal,
          });
          let body = null;
          try {
            body = await response.json();
          } catch (error) {
            body = null;
          }
          if (!response.ok || !body || body.ok === false) {
            const message = body && body.error && body.error.message
              ? body.error.message
              : `HTTP ${response.status}`;
            throw new Error(message);
          }
          publish({ snapshot: body, loading: false, refreshing: false, error: null });
        } catch (error) {
          if (abort.signal.aborted) return;
          publish({ ...state, loading: false, refreshing: false, error: toMessage(error) });
        } finally {
          if (controller === abort) controller = null;
          if (!abort.signal.aborted && queuedForce) {
            queuedForce = false;
            void refresh(true);
          }
        }
      }

      function subscribe(listener) {
        listeners.add(listener);
        subscribers += 1;

        if (subscribers === 1) {
          void refresh(false);
          timer = setInterval(() => {
            if (document.hidden) return;
            void refresh(false);
          }, POLL_MS);
          document.addEventListener('visibilitychange', onVisibilityChange);
        }

        return () => {
          listeners.delete(listener);
          subscribers -= 1;
          if (subscribers > 0) return;
          if (timer !== null) {
            clearInterval(timer);
            timer = null;
          }
          document.removeEventListener('visibilitychange', onVisibilityChange);
          queuedForce = false;
          if (controller !== null) {
            controller.abort();
            controller = null;
          }
        };
      }

      return { subscribe, getSnapshot: () => state, refresh };
    }

    function useFeed(feed) {
      return useSyncExternalStore(feed.subscribe, feed.getSnapshot, feed.getSnapshot);
    }

    function useNowMs() {
      const [now, setNow] = useState(() => Date.now());
      useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
      }, []);
      return now;
    }

    // ---- Shared bits ------------------------------------------------------

    function Skeleton({ t }) {
      return h('div', { className: 'dhs-skeleton', role: 'status', 'aria-label': t('state.loading') },
        h('div', { className: 'dhs-skeleton-block', 'aria-hidden': true }),
        h('div', { className: 'dhs-skeleton-block', 'aria-hidden': true }),
        h('div', { className: 'dhs-skeleton-block', 'aria-hidden': true }),
        h('p', { className: 'dhs-skeleton-caption' }, t('state.firstScan')));
    }

    // ---- Heatmap ----------------------------------------------------------

    function dayLabel(t, cell) {
      return t('heatmap.tooltip', {
        date: cell.key,
        tokens: fmtNumber(cell.tokens),
        unit: t('unit.tokens'),
        calls: fmtNumber(cell.requests),
      });
    }

    function CellTooltip({ cell, col, row, gridWidth, t }) {
      // Open leftwards past the middle of the grid and upwards for the last
      // three rows, so the card always stays inside the content and can never
      // widen it or shift the layout.
      const flipX = (col + 0.5) * CELL_STRIDE > gridWidth * TOOLTIP_FLIP_AT;
      const flipY = row >= ROWS - 3;
      const left = flipX ? col * CELL_STRIDE - 2 : col * CELL_STRIDE;
      const top = flipY ? row * CELL_STRIDE - 2 : row * CELL_STRIDE + CELL_SIZE + 2;
      return h('div', {
        className: 'dhs-tooltip',
        role: 'tooltip',
        style: {
          left: `${left}px`,
          top: `${top}px`,
          transform: `translate(${flipX ? '-100%' : '0'}, ${flipY ? '-100%' : '0'})`,
        },
      }, dayLabel(t, cell));
    }

    function HeatmapSection({ snapshot, days, t }) {
      const scrollerRef = useRef(null);
      const [hover, setHover] = useState(null);
      // Keyed on the snapshot date string so the calendar is rebuilt only when
      // the day or the data actually changes, not on the one-second tick.
      const calendar = useMemo(() => {
        const today = parseDay(snapshot.today);
        return today === null ? null : buildCalendar(today, days);
      }, [snapshot.today, days]);

      if (calendar === null || days.length === 0) {
        return h('section', { className: 'dhs-section' },
          h('div', { className: 'dhs-section-head' },
            h('h2', { className: 'dhs-section-title' }, t('heatmap.title'))),
          h('p', { className: 'dhs-empty' }, t('heatmap.empty')));
      }

      // The grid is one tab stop; arrow keys move between the days that carry
      // data, so reading a day never requires tabbing through the empty cells.
      const focusDay = (key) => {
        const wrap = scrollerRef.current;
        if (wrap === null || key === undefined) return;
        const element = wrap.querySelector(`[data-day="${key}"]`);
        if (element === null) return;
        element.focus({ preventScroll: true });
        element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      };

      const onKeyDown = (event) => {
        const keys = calendar.activeKeys;
        if (keys.length === 0) return;
        const vertical = event.key === 'ArrowDown' || event.key === 'ArrowUp';
        if (!vertical && event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        const target = event.target;
        const current = target !== null && typeof target.getAttribute === 'function'
          ? target.getAttribute('data-day')
          : null;
        const currentDate = current === null ? null : parseDay(current);
        if (currentDate === null) {
          focusDay(keys[keys.length - 1]);
          return;
        }
        if (!vertical) {
          const index = keys.indexOf(current);
          const next = keys[index + (event.key === 'ArrowRight' ? 1 : -1)];
          if (next !== undefined) focusDay(next);
          return;
        }
        // Vertical: the nearest active day at least a week away in that direction.
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        const wanted = addDays(currentDate, direction * 7).getTime();
        let best = null;
        for (const candidate of keys) {
          const date = parseDay(candidate);
          if (date === null) continue;
          const distance = (date.getTime() - wanted) * direction;
          if (distance < 0) continue;
          if (best === null || distance < best.distance) best = { key: candidate, distance };
        }
        if (best !== null) focusDay(best.key);
      };

      const gridWidth = calendar.columns.length * CELL_SIZE + (calendar.columns.length - 1) * CELL_GAP;
      const summary = t('heatmap.summary', {
        days: HEAT_DAYS,
        active: fmtNumber(calendar.active),
        max: fmtNumber(calendar.max),
        total: fmtNumber(calendar.total),
      });

      const monthLabels = calendar.months.map(label => h('span', {
        key: label.col,
        className: 'dhs-month',
        style: { left: `${label.col * CELL_STRIDE}px` },
      }, t(`month.${label.month + 1}`)));

      const weekdayLabels = WEEKDAY_KEYS.map((key, row) => h('span', {
        key: row,
        className: 'dhs-weekday',
      }, key === null ? '' : t(key)));

      const columns = calendar.columns.map((column, col) => h('div', {
        key: column.key,
        className: 'dhs-col',
      }, column.cells.map((cell, row) => {
        // Days outside the 30-day window get no data element: a blank
        // placeholder keeps the column height fixed without pretending the day
        // had zero usage.
        if (cell.outside) {
          return h('div', { key: row, className: 'dhs-cell dhs-cell-outside', 'aria-hidden': true });
        }
        // A day without usage is decoration; a day with usage is focusable so
        // keyboard and touch users can read it (the tooltip follows focus).
        const hasData = cell.tokens > 0 || cell.requests > 0;
        return h('div', {
          key: row,
          className: `dhs-cell dhs-cell-${cell.level}`,
          role: hasData ? 'img' : undefined,
          'data-day': hasData ? cell.key : undefined,
          'aria-label': hasData ? dayLabel(t, cell) : undefined,
          'aria-hidden': hasData ? undefined : true,
          tabIndex: hasData ? -1 : undefined,
          onMouseEnter: () => setHover({ col, row }),
          onFocus: hasData ? () => setHover({ col, row }) : undefined,
        });
      })));

      const body = h('div', { className: 'dhs-heat-body' },
        h('div', { className: 'dhs-month-row', 'aria-hidden': true },
          h('div', { className: 'dhs-gutter-spacer' }),
          h('div', { className: 'dhs-month-track', style: { width: `${gridWidth}px` } }, monthLabels)),
        h('div', { className: 'dhs-heat-row' },
          h('div', { className: 'dhs-gutter', 'aria-hidden': true }, weekdayLabels),
          h('div', { className: 'dhs-cells-wrap' },
            h('div', { className: 'dhs-cols' }, columns),
            hover === null
              ? null
              : h(CellTooltip, {
                  cell: calendar.columns[hover.col].cells[hover.row],
                  col: hover.col,
                  row: hover.row,
                  gridWidth,
                  t,
                }))));

      return h('section', { className: 'dhs-section' },
        h('div', { className: 'dhs-section-head' },
          h('div', null,
            h('h2', { className: 'dhs-section-title' }, t('heatmap.title')),
            h('p', { className: 'dhs-section-meta' }, t('heatmap.meta', {
              days: HEAT_DAYS,
              timezone: snapshot.timezone || '—',
            })))),
        h('div', {
          className: 'dhs-heat-scroll',
          ref: scrollerRef,
          tabIndex: 0,
          role: 'group',
          'aria-label': t('heatmap.aria', { days: HEAT_DAYS }),
          onKeyDown,
          onFocus: (event) => {
            // Tabbing into the grid lands on the newest day with usage.
            if (event.target === event.currentTarget) focusDay(calendar.activeKeys[calendar.activeKeys.length - 1]);
          },
          onMouseLeave: () => setHover(null),
          onBlur: () => setHover(null),
        }, body),
        h('p', { className: 'dhs-sr-only' }, summary));
    }

    // ---- Period summary ---------------------------------------------------

    function readTotal(value) {
      const source = value && typeof value === 'object' ? value : {};
      const number = field => (Number.isFinite(source[field]) ? source[field] : 0);
      return {
        tokens: number('tokens'),
        inputTokens: number('inputTokens'),
        outputTokens: number('outputTokens'),
        cacheTokens: number('cacheTokens'),
        requests: number('requests'),
      };
    }

    function modelIdentity(item) {
      const provider = typeof item.provider === 'string' && item.provider ? item.provider : '—';
      const model = typeof item.model === 'string' && item.model ? item.model : '—';
      return { provider, model, full: `${provider}/${model}` };
    }

    /** Donut geometry: one ring, 6-step blue ramp, a small gap between slices. */
    function buildSlices(rows, totalTokens) {
      let cursor = 0;
      return rows.map((item, index) => {
        const length = totalTokens > 0 ? (item.tokens / totalTokens) * DONUT_CIRCUMFERENCE : 0;
        // A gap proportional to the slice keeps tiny models visible and stops
        // neighbouring slices from merging. It exists *between* slices, so a
        // single model (or a 100% share) must not get one: the ring closes.
        const gap = rows.length === 1 ? 0 : Math.min(2.5, length * 0.3);
        const slice = { item, index, offset: cursor, draw: Math.max(0.5, length - gap) };
        cursor += length;
        return slice;
      });
    }

    function Donut({ slices, totalTokens, modelCount, t }) {
      const center = DONUT_SIZE / 2;
      return h('svg', {
        className: 'dhs-donut',
        width: DONUT_SIZE,
        height: DONUT_SIZE,
        viewBox: `0 0 ${DONUT_SIZE} ${DONUT_SIZE}`,
        role: 'img',
        'aria-label': modelCount === 0
          ? t('summary.empty')
          : t('summary.donutAria', { n: fmtNumber(modelCount) }),
      },
        // Empty track, so a period with a single model still reads as a ring.
        h('circle', {
          cx: center,
          cy: center,
          r: DONUT_RADIUS,
          fill: 'none',
          stroke: 'var(--dsw-alias-border-l1)',
          strokeWidth: DONUT_STROKE,
        }),
        h('g', { transform: `rotate(-90 ${center} ${center})` },
          slices.map(slice => h('circle', {
            key: modelIdentity(slice.item).full,
            className: `dhs-donut-seg dhs-slice-${slice.index % SLICE_COUNT}`,
            cx: center,
            cy: center,
            r: DONUT_RADIUS,
            fill: 'none',
            strokeWidth: DONUT_STROKE,
            // One model covers the whole circumference; drawing it with a dash
            // array would leave a seam where the dash starts and ends.
            ...(slices.length === 1 ? {} : {
              strokeDasharray: `${slice.draw} ${DONUT_CIRCUMFERENCE}`,
              strokeDashoffset: -slice.offset,
            }),
          }, h('title', null, [
            modelIdentity(slice.item).full,
            `${fmtNumber(slice.item.tokens)} ${t('unit.tokens')}`,
            t('summary.share', { percent: sharePercent(slice.item.tokens, totalTokens) }),
          ].join(' · '))))));
    }

    function SummarySection({ snapshot, t }) {
      const [periodId, setPeriodId] = useState(PERIODS[0].id);
      const tabsRef = useRef(null);
      const totals = snapshot.totals && typeof snapshot.totals === 'object' ? snapshot.totals : {};
      const models = snapshot.models && typeof snapshot.models === 'object' ? snapshot.models : {};
      const period = PERIODS.find(item => item.id === periodId) ?? PERIODS[0];
      const total = readTotal(totals[period.id]);
      const rows = (Array.isArray(models[period.id]) ? models[period.id] : [])
        .filter(item => item && Number.isFinite(item.tokens) && item.tokens > 0)
        .sort((left, right) => right.tokens - left.tokens);
      const startText = period.startKey === null ? null : snapshot[period.startKey];
      const startDate = typeof startText === 'string' && startText ? startText : null;
      // The provider is only noise when every model id is unique; show it when
      // two entries share the same visible model name.
      const nameCounts = new Map();
      for (const item of rows) {
        const name = modelIdentity(item).model;
        nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
      }
      const empty = total.tokens === 0 && total.requests === 0;
      const slices = empty ? [] : buildSlices(rows, total.tokens);
      const breakdown = [
        { key: 'stats.input', value: total.inputTokens },
        { key: 'stats.output', value: total.outputTokens },
      ];
      // An older Host omits cacheTokens; a zero row would be noise, so drop it.
      if (total.cacheTokens > 0) breakdown.push({ key: 'stats.cache', value: total.cacheTokens });

      const focusTab = (id) => {
        const list = tabsRef.current;
        if (list === null) return;
        const element = list.querySelector(`[data-period="${id}"]`);
        if (element !== null) element.focus();
      };

      const onTabKeyDown = (event, index) => {
        const last = PERIODS.length - 1;
        let nextIndex = null;
        if (event.key === 'ArrowRight') nextIndex = index === last ? 0 : index + 1;
        else if (event.key === 'ArrowLeft') nextIndex = index === 0 ? last : index - 1;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = last;
        if (nextIndex === null) return;
        event.preventDefault();
        const next = PERIODS[nextIndex];
        setPeriodId(next.id);
        // Focus the tab that becomes selected, after React commits the state.
        requestAnimationFrame(() => focusTab(next.id));
      };

      const tabs = h('div', {
        className: 'dhs-tabs',
        role: 'tablist',
        'aria-label': t('summary.tabsAria'),
        ref: tabsRef,
      }, PERIODS.map((item, index) => h('button', {
        key: item.id,
        type: 'button',
        role: 'tab',
        id: `dhs-tab-${item.id}`,
        className: 'dhs-tab',
        'data-period': item.id,
        'aria-selected': item.id === period.id ? 'true' : 'false',
        'aria-controls': 'dhs-period-panel',
        tabIndex: item.id === period.id ? 0 : -1,
        onClick: () => setPeriodId(item.id),
        onKeyDown: event => onTabKeyDown(event, index),
      }, t(item.labelKey))));

      const panel = h('div', {
        className: 'dhs-panel',
        role: 'tabpanel',
        id: 'dhs-period-panel',
        'aria-labelledby': `dhs-tab-${period.id}`,
      },
        h('div', { className: 'dhs-stats' },
          h('div', { className: 'dhs-stats-total' },
            h('span', { className: 'dhs-stats-number' }, fmtNumber(total.tokens)),
            h('span', { className: 'dhs-stats-unit' }, t('unit.tokens')),
            startDate === null
              ? null
              : h('span', { className: 'dhs-stats-since' }, t('summary.since', { date: startDate }))),
          // One line per component: narrower than a single inline sentence, so
          // the donut can start right beside the numbers.
          h('dl', { className: 'dhs-breakdown' },
            breakdown.map(row => [
              h('dt', { key: `${row.key}-label`, className: 'dhs-breakdown-label' }, t(row.key)),
              h('dd', { key: `${row.key}-value`, className: 'dhs-breakdown-value' }, fmtNumber(row.value)),
            ])),
          h('p', { className: 'dhs-stats-meta' },
            h('span', null, t('summary.requests', { n: fmtNumber(total.requests) })))),
        h('div', { className: 'dhs-donut-area' },
          h(Donut, { slices, totalTokens: total.tokens, modelCount: rows.length, t }),
          rows.length === 0
            // The empty ring keeps its place; the legend spot explains it.
            ? h('p', { className: 'dhs-slices-empty' }, t('summary.empty'))
            : h('ul', { className: 'dhs-slices' }, rows.map((item, index) => {
                const identity = modelIdentity(item);
                return h('li', { key: identity.full, className: 'dhs-slice', title: identity.full },
                  h('span', { className: `dhs-slice-dot dhs-slice-${index % SLICE_COUNT}`, 'aria-hidden': true }),
                  h('span', { className: 'dhs-slice-name' }, (nameCounts.get(identity.model) || 0) > 1 ? identity.full : identity.model),
                  h('span', { className: 'dhs-slice-count' }, fmtNumber(item.tokens)),
                  h('span', { className: 'dhs-slice-share' }, t('summary.share', {
                    percent: sharePercent(item.tokens, total.tokens),
                  })));
              }))));

      return h('section', { className: 'dhs-section' },
        h('div', { className: 'dhs-section-head' },
          h('h2', { className: 'dhs-section-title' }, t('summary.title'))),
        tabs,
        panel);
    }

    // ---- Page -------------------------------------------------------------

    function updatedLabel(t, ageSeconds, generatedAt) {
      if (ageSeconds < 5) return t('updated.justNow');
      if (ageSeconds < 120) return t('updated.seconds', { n: Math.round(ageSeconds) });
      if (ageSeconds < 7200) return t('updated.minutes', { n: Math.round(ageSeconds / 60) });
      return t('updated.clock', { time: fmtClock(generatedAt) });
    }

    function StatisticPage({ feed, t }) {
      const state = useFeed(feed);
      const now = useNowMs();
      const snapshot = state.snapshot;
      const days = useMemo(
        () => (snapshot && Array.isArray(snapshot.days) ? snapshot.days : []),
        [snapshot],
      );

      const ageSeconds = snapshot ? Math.max(0, (now - snapshot.generatedAt) / 1000) : 0;
      const stale = Boolean(snapshot) && ageSeconds > STALE_MS / 1000;
      const coverage = snapshot && snapshot.coverage && typeof snapshot.coverage === 'object'
        ? snapshot.coverage
        : {};
      const refreshInfo = snapshot && snapshot.refresh && typeof snapshot.refresh === 'object'
        ? snapshot.refresh
        : {};
      const scopeProviders = snapshot && snapshot.scope && Array.isArray(snapshot.scope.providers)
        ? snapshot.scope.providers.filter((name) => typeof name === 'string' && name.length > 0)
        : [];
      const updatedTitle = snapshot
        ? t('updated.detail', {
            time: fmtDateTime(Number.isFinite(refreshInfo.finishedAt) && refreshInfo.finishedAt > 0
              ? refreshInfo.finishedAt
              : snapshot.generatedAt),
            timezone: typeof snapshot.timezone === 'string' ? snapshot.timezone : '—',
          })
        : undefined;

      return h('div', { className: 'dhs-page' },
        h('div', { className: 'dhs-inner' },
          h('header', { className: 'dhs-header', 'data-window-drag': true },
            h('div', { className: 'dhs-header-text' },
              h('h1', { className: 'dhs-title' }, t('page.title')),
              h('p', { className: 'dhs-subtitle' }, t('page.subtitle')),
              snapshot ? h('p', { className: 'dhs-updated', title: updatedTitle }, updatedLabel(t, ageSeconds, snapshot.generatedAt)) : null),
            h('div', { className: 'dhs-actions' },
              h('button', {
                type: 'button',
                className: 'dhs-btn',
                disabled: state.refreshing,
                onClick: () => void feed.refresh(true),
              }, state.refreshing ? t('action.refreshing') : t('action.refresh')))),

          snapshot
            ? h('div', { className: 'dhs-meta' },
                scopeProviders.length === 0
                  ? null
                  : h('span', null, t('meta.scope', { providers: scopeProviders.join(', ') })),
                h('span', null, t('meta.sessions', { n: fmtNumber(coverage.sessions) })),
                Number.isFinite(coverage.failed) && coverage.failed > 0
                  ? h('span', { className: 'dhs-meta-warn' }, t('meta.failed', { n: fmtNumber(coverage.failed) }))
                  : null,
                coverage.scanning === true ? h('span', null, t('meta.scanning')) : null)
            : null,

          stale ? h('div', { className: 'dhs-banner dhs-banner-stale' }, ageSeconds < 120
            ? t('state.stale', { seconds: fmtNumber(Math.round(ageSeconds)) })
            : t('state.staleMinutes', { minutes: fmtNumber(Math.max(1, Math.ceil(ageSeconds / 60))) })) : null,

          state.error
            ? h('div', { className: 'dhs-banner', role: 'alert' },
                h('span', { className: 'dhs-banner-body' },
                  h('span', { className: 'dhs-banner-title' }, t('error.title')),
                  ' ',
                  h('span', { className: 'dhs-banner-message' }, t('error.message', { message: state.error }))),
                h('button', {
                  type: 'button',
                  className: 'dhs-btn',
                  disabled: state.refreshing,
                  onClick: () => void feed.refresh(true),
                }, t('action.retry')))
            : null,

          snapshot === null && state.loading ? h(Skeleton, { t }) : null,

          snapshot
            ? h(HeatmapSection, { snapshot, days, t })
            : null,
          snapshot
            ? h(SummarySection, { snapshot, t })
            : null,

          snapshot ? h('p', { className: 'dhs-note' }, t('page.note')) : null));
    }

    // ---- Sidebar icon -----------------------------------------------------

    function StatisticIcon({ size = 20 }) {
      const squares = [];
      for (let index = 0; index < GLYPH.rows * GLYPH.columns; index += 1) {
        const row = Math.floor(index / GLYPH.columns);
        const col = index % GLYPH.columns;
        squares.push(h('rect', {
          key: index,
          x: GLYPH.x + col * GLYPH.step,
          y: GLYPH.y + row * GLYPH.step,
          width: GLYPH.size,
          height: GLYPH.size,
          rx: 1.1,
          fill: 'currentColor',
          fillOpacity: GLYPH_OPACITY[GLYPH_LEVELS[index] - 1],
        }));
      }
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 36 36',
        fill: 'none',
        'aria-hidden': true,
        style: { display: 'block' },
      }, squares);
    }

    // ---- Client plugin ----------------------------------------------------

    const feed = createFeed(API_PATH);

    return {
      inject: ['slots', 'locale', 'theme'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'statistic: dictionaries');
        ctx.effect(() => {
          const theme = ctx.theme;
          if (!theme || typeof theme.overrideTokens !== 'function') {
            // Older hosts: the CSS fallbacks still render both schemes.
            return undefined;
          }
          return theme.overrideTokens(THEME_SOURCE, { ...HEAT_TOKENS, ...SLICE_TOKENS });
        }, 'statistic: heatmap palette');
        ctx.effect(() => {
          const style = document.createElement('style');
          style.dataset.pluginCss = 'deepseek-harness-statistic';
          style.textContent = CSS;
          document.head.appendChild(style);
          return () => style.remove();
        }, 'statistic: styles');

        const t = ctx.locale.bind(NS);
        const Page = props => h(StatisticPage, { ...props, feed, t });
        const Icon = props => h(StatisticIcon, props);

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 40,
          label: () => t('panel.title'),
          locale: NS,
        }, Icon));
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
        }, Page));
      },
    };
  },
});
