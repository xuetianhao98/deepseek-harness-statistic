import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildOverview,
  extractUsage,
  localDayKey,
  periodStarts,
} from '../lib/aggregate.js';

let nextSeq = 1;

function assistantMessage({ time, usage, provider = 'deepseek-account', model = 'deepseek-flash', interrupted = false, seq, sourceKind = 'model' }) {
  return {
    type: 'assistant/message',
    seq: seq ?? nextSeq++,
    time,
    data: {
      turn: 1,
      step: 1,
      message: {
        role: 'assistant',
        source: { kind: sourceKind, provider, model },
      },
      stream: [],
      ...(usage ? { usage } : {}),
      ...(interrupted ? { interrupted: true } : {}),
    },
  };
}

function entry(time, { tokens = 0, inputTokens = 0, outputTokens = 0, provider = 'deepseek-account', model = 'deepseek-flash' } = {}) {
  return { t: time, provider, model, tokens, inputTokens, outputTokens };
}

const coverage = { sessions: 0, scanned: 0, failed: 0, scanning: false };
const refresh = { startedAt: 0, finishedAt: 0, fullScans: 0 };

function overviewWith(entries, { now = new Date(2026, 11, 1, 12, 0, 0).getTime() } = {}) {
  return buildOverview({
    sessions: [{ entries }],
    now,
    timezone: 'Asia/Shanghai',
    coverage,
    refresh,
  });
}

test('tokens fall back to the component sum when totalTokens is absent', () => {
  const time = new Date(2026, 11, 1, 10, 0, 0).getTime();
  const events = [assistantMessage({
    time,
    usage: { inputTokens: 7194, outputTokens: 142, cacheReadTokens: 11264, cacheWriteTokens: 0 },
  })];
  const entries = extractUsage(events);
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0], {
    t: time,
    provider: 'deepseek-account',
    model: 'deepseek-flash',
    tokens: 18600,
    inputTokens: 7194,
    outputTokens: 142,
    cacheTokens: 11264,
  });
});

test('an exact totalTokens is authoritative over the component sum', () => {
  const time = new Date(2026, 11, 1, 10, 0, 0).getTime();
  const [entry] = extractUsage([assistantMessage({
    time,
    usage: { inputTokens: 10, outputTokens: 5, totalTokens: 99, cacheReadTokens: 1_000 },
  })]);
  assert.equal(entry.tokens, 99);
  assert.equal(entry.inputTokens, 10);
  assert.equal(entry.outputTokens, 5);
});

test('usage-less assistant messages and every other event type are ignored', () => {
  const time = new Date(2026, 11, 1, 10, 0, 0).getTime();
  const events = [
    assistantMessage({ time }),
    { type: 'user/message', seq: 900, time, data: { usage: { inputTokens: 1, outputTokens: 1 } } },
    { type: 'tool/result', seq: 901, time, data: {} },
    null,
  ];
  assert.deepEqual(extractUsage(events), []);
  assert.deepEqual(extractUsage(undefined), []);
});

test('interrupted assistant messages still count their usage', () => {
  const time = new Date(2026, 11, 1, 10, 0, 0).getTime();
  const entries = extractUsage([assistantMessage({
    time,
    interrupted: true,
    usage: { inputTokens: 20, outputTokens: 5 },
  })]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].tokens, 25);
});

test('a duplicated event seq is counted once', () => {
  const time = new Date(2026, 11, 1, 10, 0, 0).getTime();
  const event = assistantMessage({ time, seq: 7, usage: { inputTokens: 3, outputTokens: 4 } });
  const entries = extractUsage([event, { ...event }, { ...event, data: { ...event.data } }]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].tokens, 7);
});

test('a usage-bearing message without a model source falls back to unknown', () => {
  const time = new Date(2026, 11, 1, 10, 0, 0).getTime();
  const [entry] = extractUsage([assistantMessage({
    time,
    sourceKind: 'replay',
    usage: { inputTokens: 1, outputTokens: 2 },
  })]);
  assert.equal(entry.provider, 'unknown');
  assert.equal(entry.model, 'unknown');
});

test('localDayKey is a zero-padded local calendar date', () => {
  assert.equal(localDayKey(new Date(2026, 0, 5, 0, 0, 0).getTime()), '2026-01-05');
  assert.equal(localDayKey(new Date(2026, 11, 1, 23, 59, 59).getTime()), '2026-12-01');
  assert.equal(localDayKey(new Date(2025, 11, 31, 23, 59, 0).getTime()), '2025-12-31');
});

test('weekStart is the Monday of the local week', () => {
  // 2026-12-06 is a Sunday, so its week began on Monday 2026-11-30.
  assert.deepEqual(periodStarts(new Date(2026, 11, 6, 12, 0, 0).getTime()), {
    today: '2026-12-06',
    weekStart: '2026-11-30',
    monthStart: '2026-12-01',
  });
  // A Monday starts its own week.
  assert.equal(periodStarts(new Date(2026, 11, 7, 0, 0, 0).getTime()).weekStart, '2026-12-07');
  // A mid-week day belongs to that Monday.
  assert.equal(periodStarts(new Date(2026, 11, 9, 12, 0, 0).getTime()).weekStart, '2026-12-07');
  // The following Sunday still belongs to the same Monday.
  assert.equal(periodStarts(new Date(2026, 11, 13, 12, 0, 0).getTime()).weekStart, '2026-12-07');
  // January 1st starts a new month and its week began in the previous month.
  assert.deepEqual(periodStarts(new Date(2026, 0, 1, 9, 0, 0).getTime()), {
    today: '2026-01-01',
    weekStart: '2025-12-29',
    monthStart: '2026-01-01',
  });
});

test('days bucket separately across a year boundary and periods use >=', () => {
  const dec31 = new Date(2025, 11, 31, 23, 59, 0).getTime();
  const jan1 = new Date(2026, 0, 1, 0, 1, 0).getTime();
  const jan2 = new Date(2026, 0, 2, 8, 0, 0).getTime();
  const now = new Date(2026, 0, 2, 12, 0, 0).getTime();
  const overview = overviewWith([
    entry(dec31, { tokens: 5, inputTokens: 3, outputTokens: 2 }),
    entry(jan1, { tokens: 7, inputTokens: 4, outputTokens: 3 }),
    entry(jan2, { tokens: 11, inputTokens: 6, outputTokens: 5 }),
  ], { now });

  assert.equal(overview.today, '2026-01-02');
  assert.equal(overview.monthStart, '2026-01-01');
  assert.equal(overview.weekStart, '2025-12-29');
  assert.deepEqual(overview.days, [
    { date: '2025-12-31', tokens: 5, requests: 1 },
    { date: '2026-01-01', tokens: 7, requests: 1 },
    { date: '2026-01-02', tokens: 11, requests: 1 },
  ]);
  assert.equal(overview.firstDay, '2025-12-31');
  assert.deepEqual(overview.totals.all, { tokens: 23, inputTokens: 13, outputTokens: 10, cacheTokens: 0, requests: 3 });
  assert.deepEqual(overview.totals.month, { tokens: 18, inputTokens: 10, outputTokens: 8, cacheTokens: 0, requests: 2 });
  assert.deepEqual(overview.totals.week, { tokens: 23, inputTokens: 13, outputTokens: 10, cacheTokens: 0, requests: 3 });
  assert.deepEqual(overview.totals.today, { tokens: 11, inputTokens: 6, outputTokens: 5, cacheTokens: 0, requests: 1 });
});

test('period filtering is inclusive at each period start', () => {
  // Wednesday 2026-12-09: weekStart 12-07, monthStart 12-01, today 12-09.
  const now = new Date(2026, 11, 9, 12, 0, 0).getTime();
  const overview = overviewWith([
    entry(new Date(2026, 10, 30, 12, 0, 0).getTime(), { tokens: 1 }),
    entry(new Date(2026, 11, 1, 0, 0, 0).getTime(), { tokens: 2 }),
    entry(new Date(2026, 11, 6, 12, 0, 0).getTime(), { tokens: 4 }),
    entry(new Date(2026, 11, 7, 0, 0, 0).getTime(), { tokens: 8 }),
    entry(new Date(2026, 11, 9, 8, 0, 0).getTime(), { tokens: 16 }),
  ], { now });

  assert.deepEqual(overview.totals.all, { tokens: 31, inputTokens: 0, outputTokens: 0, cacheTokens: 0, requests: 5 });
  assert.deepEqual(overview.totals.month, { tokens: 30, inputTokens: 0, outputTokens: 0, cacheTokens: 0, requests: 4 });
  assert.deepEqual(overview.totals.week, { tokens: 24, inputTokens: 0, outputTokens: 0, cacheTokens: 0, requests: 2 });
  assert.deepEqual(overview.totals.today, { tokens: 16, inputTokens: 0, outputTokens: 0, cacheTokens: 0, requests: 1 });
});

test('models fold per provider and model, sorted by tokens descending', () => {
  const time = new Date(2026, 11, 1, 12, 0, 0).getTime();
  const overview = overviewWith([
    entry(time, { tokens: 30, inputTokens: 20, outputTokens: 10, provider: 'zeta', model: 'beta' }),
    entry(time, { tokens: 90, inputTokens: 60, outputTokens: 30, provider: 'deepseek-account', model: 'deepseek-flash' }),
    entry(time, { tokens: 30, inputTokens: 18, outputTokens: 12, provider: 'acme', model: 'alpha' }),
  ]);

  assert.deepEqual(overview.models.all, [
    { provider: 'deepseek-account', model: 'deepseek-flash', tokens: 90, inputTokens: 60, outputTokens: 30, cacheTokens: 0, requests: 1 },
    { provider: 'acme', model: 'alpha', tokens: 30, inputTokens: 18, outputTokens: 12, cacheTokens: 0, requests: 1 },
    { provider: 'zeta', model: 'beta', tokens: 30, inputTokens: 20, outputTokens: 10, cacheTokens: 0, requests: 1 },
  ]);
  // One entry per (provider, model) pair; the pair sum is folded once.
  assert.equal(overview.models.all.length, 3);
  assert.equal(overview.models.all.reduce((sum, item) => sum + item.tokens, 0), overview.totals.all.tokens);
  assert.deepEqual(overview.models.today, overview.models.all);
});

test('model entries for the same pair are folded into one row', () => {
  const time = new Date(2026, 11, 1, 12, 0, 0).getTime();
  const overview = overviewWith([
    entry(time, { tokens: 10, inputTokens: 6, outputTokens: 4 }),
    entry(time + 60_000, { tokens: 20, inputTokens: 12, outputTokens: 8 }),
  ]);
  assert.deepEqual(overview.models.all, [
    { provider: 'deepseek-account', model: 'deepseek-flash', tokens: 30, inputTokens: 18, outputTokens: 12, cacheTokens: 0, requests: 2 },
  ]);
  assert.equal(overview.days.length, 1);
});

test('firstDay is null when there is no usage, and zero-token days are kept', () => {
  const empty = buildOverview({ sessions: [], now: new Date(2026, 11, 1, 12).getTime(), timezone: 'UTC', coverage, refresh });
  assert.equal(empty.firstDay, null);
  assert.deepEqual(empty.days, []);
  assert.deepEqual(empty.totals.all, { tokens: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0, requests: 0 });
  assert.deepEqual(empty.models.all, []);

  const zeroTokens = overviewWith([
    entry(new Date(2026, 11, 1, 12, 0, 0).getTime(), { tokens: 0 }),
  ]);
  assert.equal(zeroTokens.firstDay, null);
  assert.deepEqual(zeroTokens.days, [{ date: '2026-12-01', tokens: 0, requests: 1 }]);
});

test('the overview object keeps the frozen shape and passes coverage/refresh through', () => {
  const now = new Date(2026, 11, 1, 12, 0, 0).getTime();
  const overview = buildOverview({
    sessions: [],
    now,
    timezone: 'Asia/Shanghai',
    coverage: { sessions: 102, scanned: 101, failed: 1, scanning: true },
    refresh: { startedAt: 1, finishedAt: 2, fullScans: 3 },
  });

  assert.deepEqual(Object.keys(overview), [
    'ok', 'generatedAt', 'timezone', 'today', 'weekStart', 'monthStart', 'scope',
    'firstDay', 'days', 'totals', 'models', 'coverage', 'refresh',
  ]);
  assert.deepEqual(overview.scope, { providers: [] });
  assert.deepEqual(Object.keys(overview.totals), ['all', 'month', 'week', 'today']);
  assert.deepEqual(Object.keys(overview.models), ['all', 'month', 'week', 'today']);
  assert.deepEqual(Object.keys(overview.totals.all), ['tokens', 'inputTokens', 'outputTokens', 'cacheTokens', 'requests']);
  assert.equal(overview.ok, true);
  assert.equal(overview.generatedAt, now);
  assert.equal(overview.timezone, 'Asia/Shanghai');
  assert.equal(overview.today, '2026-12-01');
  assert.equal(overview.weekStart, '2026-11-30');
  assert.equal(overview.monthStart, '2026-12-01');
  assert.deepEqual(overview.coverage, { sessions: 102, scanned: 101, failed: 1, scanning: true });
  assert.deepEqual(overview.refresh, { startedAt: 1, finishedAt: 2, fullScans: 3 });
});

test('overview numbers stay integers for whole-token inputs', () => {
  const time = new Date(2026, 11, 1, 12, 0, 0).getTime();
  const overview = overviewWith([entry(time, { tokens: 7194, inputTokens: 7194, outputTokens: 0 })]);
  for (const value of Object.values(overview.totals.all)) assert.ok(Number.isInteger(value), `not an integer: ${value}`);
  for (const item of overview.models.all) {
    for (const value of Object.values(item)) {
      if (typeof value === 'number') assert.ok(Number.isInteger(value), `not an integer: ${value}`);
    }
  }
});


// ---- provider scope ------------------------------------------------------

/** Build an overview whose entries span several providers. */
function scopedOverview({ includeProviders } = {}) {
  const now = new Date(2026, 11, 1, 12, 0, 0).getTime();
  const entries = [
    entry(now, { tokens: 100, inputTokens: 100, provider: 'deepseek-account', model: 'deepseek-flash' }),
    entry(now, { tokens: 40, inputTokens: 40, provider: 'deeproute', model: 'deepseek-v4.1-flash-1017' }),
    entry(now, { tokens: 7, inputTokens: 7, provider: 'deeproute-office', model: 'deepseek-v4.1-flash-1017' }),
  ];
  return buildOverview({ sessions: [{ entries }], now, timezone: 'Asia/Shanghai', includeProviders });
}

test('includeProviders counts only the listed providers everywhere', () => {
  const overview = scopedOverview({ includeProviders: ['deepseek-account'] });

  assert.equal(overview.totals.all.tokens, 100);
  assert.equal(overview.totals.all.requests, 1);
  assert.equal(overview.totals.today.tokens, 100);
  assert.deepEqual(overview.days, [{ date: '2026-12-01', tokens: 100, requests: 1 }]);
  assert.deepEqual(overview.models.all.map((item) => `${item.provider}/${item.model}`), [
    'deepseek-account/deepseek-flash',
  ]);
  assert.deepEqual(overview.scope, { providers: ['deepseek-account'] });
});

test('no provider filter, or an empty one, counts every provider', () => {
  for (const includeProviders of [undefined, []]) {
    const overview = scopedOverview({ includeProviders });
    assert.equal(overview.totals.all.tokens, 147);
    assert.equal(overview.totals.all.requests, 3);
    assert.equal(overview.models.all.length, 3);
    assert.deepEqual(overview.scope, { providers: [] });
  }
});

test('the provider scope is reported sorted and deduplicated by the caller', () => {
  const overview = scopedOverview({ includeProviders: ['zeta', 'acme'] });
  assert.deepEqual(overview.scope.providers, ['acme', 'zeta']);
  assert.equal(overview.totals.all.tokens, 0);
});
