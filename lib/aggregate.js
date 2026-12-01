/**
 * Pure token-usage aggregation for the statistic panel.
 *
 * Everything here is a plain function over plain data: no DSH imports, no I/O
 * and no clock reads unless the caller passes `now`. The usage store owns the
 * cache and the HTTP surface merely renders the object built here.
 */

/** Two-digit zero padding for calendar fields. */
function pad2(value) {
  return value < 10 ? `0${value}` : String(value);
}

/** Coerce a counter to a finite number without rounding anything away. */
function count(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Local-calendar `YYYY-MM-DD` key for an epoch-millisecond timestamp.
 *
 * Deliberately built from the Host process timezone's getFullYear/getMonth/
 * getDate: slicing a UTC ISO string would bucket messages into the wrong day.
 */
export function localDayKey(time) {
  const date = new Date(count(time));
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Tokens accounted for one assistant message.
 *
 * A provider total is authoritative; when the adapter omitted it, the stored
 * components (including cache reads/writes) are the same sum as the provider
 * total, so derive it from them instead of dropping the message.
 */
function messageTokens(usage) {
  if (typeof usage.totalTokens === 'number' && Number.isFinite(usage.totalTokens)) {
    return usage.totalTokens;
  }
  return count(usage.inputTokens)
    + count(usage.outputTokens)
    + count(usage.cacheReadTokens)
    + count(usage.cacheWriteTokens);
}

/**
 * Fold one session's events into cache entries.
 *
 * Only `assistant/message` carrying `usage` is accounted; messages without
 * usage carry no accounting, and interrupted messages still consumed tokens so
 * they are counted. Duplicate `seq` values are ignored: a full log read must
 * never count the same event twice.
 *
 * @param {Iterable<object>|undefined|null} events
 * @returns {Array<{ t: number, provider: string, model: string, tokens: number, inputTokens: number, outputTokens: number, cacheTokens: number }>}
 */
export function extractUsage(events) {
  const entries = [];
  if (!events) return entries;
  const seenSeqs = new Set();
  for (const event of events) {
    if (!event || event.type !== 'assistant/message') continue;
    if (typeof event.seq === 'number') {
      if (seenSeqs.has(event.seq)) continue;
      seenSeqs.add(event.seq);
    }
    const usage = event.data?.usage;
    if (!usage) continue;
    const source = event.data?.message?.source;
    const modelSource = source && source.kind === 'model' ? source : undefined;
    entries.push({
      t: count(event.time),
      provider: typeof modelSource?.provider === 'string' ? modelSource.provider : 'unknown',
      model: typeof modelSource?.model === 'string' ? modelSource.model : 'unknown',
      tokens: messageTokens(usage),
      inputTokens: count(usage.inputTokens),
      outputTokens: count(usage.outputTokens),
      // Cache reads and writes are part of `totalTokens`; keeping them visible
      // lets the panel show why the total exceeds input + output.
      cacheTokens: count(usage.cacheReadTokens) + count(usage.cacheWriteTokens),
    });
  }
  return entries;
}

/**
 * Local day keys for the period boundaries of `now`.
 *
 * The week starts on Monday: `getDay()` counts Sunday as 0, so it is shifted
 * into a Monday-based offset before stepping back to the week's first day.
 *
 * @param {number} now epoch milliseconds
 * @returns {{ today: string, weekStart: string, monthStart: string }}
 */
export function periodStarts(now) {
  const date = new Date(count(now));
  const today = localDayKey(date.getTime());
  const monthStart = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-01`;
  const mondayOffset = (date.getDay() + 6) % 7;
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - mondayOffset);
  return { today, weekStart: localDayKey(monday.getTime()), monthStart };
}

function emptyTotal() {
  return { tokens: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0, requests: 0 };
}

function emptyModelTotal(provider, model) {
  return { provider, model, tokens: 0, inputTokens: 0, outputTokens: 0, cacheTokens: 0, requests: 0 };
}

function addToTotal(total, entry) {
  total.tokens += count(entry.tokens);
  total.inputTokens += count(entry.inputTokens);
  total.outputTokens += count(entry.outputTokens);
  total.cacheTokens += count(entry.cacheTokens);
  total.requests += 1;
}

function addToModels(models, entry) {
  const provider = typeof entry.provider === 'string' ? entry.provider : 'unknown';
  const model = typeof entry.model === 'string' ? entry.model : 'unknown';
  const key = `${provider}\u0000${model}`;
  let target = models.get(key);
  if (!target) {
    target = emptyModelTotal(provider, model);
    models.set(key, target);
  }
  target.tokens += count(entry.tokens);
  target.inputTokens += count(entry.inputTokens);
  target.outputTokens += count(entry.outputTokens);
  target.cacheTokens += count(entry.cacheTokens);
  target.requests += 1;
}

/** Highest token count first; the name tie-break keeps equal counts stable. */
function sortedModels(models) {
  return [...models.values()].sort((a, b) => (
    b.tokens - a.tokens
    || b.requests - a.requests
    || a.provider.localeCompare(b.provider)
    || a.model.localeCompare(b.model)
  ));
}

/**
 * Providers the caller wants counted.
 *
 * `undefined` or an empty list means "count every provider": the plugin passes
 * its normalized config, while a bare library call keeps its hands off.
 */
function providerFilter(includeProviders) {
  if (!Array.isArray(includeProviders)) return undefined;
  const names = includeProviders.filter((name) => typeof name === 'string' && name.length > 0);
  return names.length === 0 ? undefined : new Set(names);
}

function normalizeCoverage(coverage) {
  const source = coverage && typeof coverage === 'object' ? coverage : {};
  return {
    sessions: count(source.sessions),
    scanned: count(source.scanned),
    failed: count(source.failed),
    scanning: source.scanning === true,
  };
}

function normalizeRefresh(refresh) {
  const source = refresh && typeof refresh === 'object' ? refresh : {};
  return {
    startedAt: count(source.startedAt),
    finishedAt: count(source.finishedAt),
    fullScans: count(source.fullScans),
  };
}

/**
 * Build the frozen `/statistic/api/overview` payload from cached sessions.
 *
 * A message belongs to a period when its local day key is `>=` the period's
 * start key; `YYYY-MM-DD` strings compare chronologically, so no date parsing
 * is needed here.
 *
 * @param {{
 *   sessions?: Iterable<{ entries?: Array<object> }>,
 *   now?: number,
 *   timezone?: string,
 *   includeProviders?: readonly string[],
 *   coverage?: object,
 *   refresh?: object,
 * }} input
 * @returns {object} the overview contract object
 */
export function buildOverview({ sessions, now, timezone, includeProviders, coverage, refresh } = {}) {
  const generatedAt = count(now);
  const allowedProviders = providerFilter(includeProviders);
  const starts = periodStarts(generatedAt);
  const periods = [
    ['all', null],
    ['month', starts.monthStart],
    ['week', starts.weekStart],
    ['today', starts.today],
  ];
  const days = new Map();
  const totals = {
    all: emptyTotal(),
    month: emptyTotal(),
    week: emptyTotal(),
    today: emptyTotal(),
  };
  const models = {
    all: new Map(),
    month: new Map(),
    week: new Map(),
    today: new Map(),
  };

  for (const session of sessions ?? []) {
    for (const entry of session?.entries ?? []) {
      if (!entry) continue;
      // Only the requested providers are counted; every total, day and model
      // row below therefore describes exactly that scope.
      if (allowedProviders !== undefined && !allowedProviders.has(entry.provider)) continue;
      const day = localDayKey(entry.t);
      let bucket = days.get(day);
      if (!bucket) {
        bucket = { date: day, tokens: 0, requests: 0 };
        days.set(day, bucket);
      }
      bucket.tokens += count(entry.tokens);
      bucket.requests += 1;

      for (const [period, start] of periods) {
        if (start !== null && day < start) continue;
        addToTotal(totals[period], entry);
        addToModels(models[period], entry);
      }
    }
  }

  const dayList = [...days.values()].sort((a, b) => (
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0
  ));
  let firstDay = null;
  for (const day of dayList) {
    if (day.tokens > 0) {
      firstDay = day.date;
      break;
    }
  }

  return {
    ok: true,
    generatedAt,
    timezone: typeof timezone === 'string' && timezone
      ? timezone
      : Intl.DateTimeFormat().resolvedOptions().timeZone,
    today: starts.today,
    weekStart: starts.weekStart,
    monthStart: starts.monthStart,
    scope: {
      providers: allowedProviders === undefined ? [] : [...allowedProviders].sort(),
    },
    firstDay,
    days: dayList,
    totals,
    models: {
      all: sortedModels(models.all),
      month: sortedModels(models.month),
      week: sortedModels(models.week),
      today: sortedModels(models.today),
    },
    coverage: normalizeCoverage(coverage),
    refresh: normalizeRefresh(refresh),
  };
}
