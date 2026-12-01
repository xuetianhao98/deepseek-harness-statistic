/**
 * Incremental token-usage cache over `ctx.sessionPersistence`.
 *
 * A full read of every stored session costs about a second, so sessions are
 * cached by id and only re-read when their persistence revision or event count
 * changed, when a live `session/event` marked them dirty, or when a forced
 * refresh asks for it. `list()` only reads session metadata, so the cheap path
 * (nothing changed) never touches a log body.
 */
import { buildOverview, extractUsage } from './aggregate.js';

const DEFAULT_SCAN_CONCURRENCY = 4;
const MAX_SCAN_CONCURRENCY = 16;

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

function normalizeConcurrency(value) {
  return Number.isInteger(value) && value >= 1
    ? Math.min(value, MAX_SCAN_CONCURRENCY)
    : DEFAULT_SCAN_CONCURRENCY;
}

/**
 * @param {{
 *   sessionPersistence: { list: Function, open: Function },
 *   config?: { scanConcurrency?: number },
 *   logger?: { warn?: Function },
 * }} options
 */
export function createUsageStore({ sessionPersistence, config, logger }) {
  const scanConcurrency = normalizeConcurrency(config?.scanConcurrency);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // Provider scope for every overview this store builds; `undefined` counts all.
  const includeProviders = Array.isArray(config?.includeProviders) ? [...config.includeProviders] : undefined;

  /** @type {Map<string, { revision: unknown, eventCount: number|undefined, entries: Array<object> }>} */
  const cache = new Map();
  /** Sessions that appended an assistant message since the last scan. */
  const dirty = new Set();

  let listedSessions = 0;
  let failedSessions = 0;
  const refresh = { startedAt: 0, finishedAt: 0, fullScans: 0 };

  let inflight = null;
  let inflightForced = false;
  let disposed = false;

  /**
   * Read one session's full log through a read handle. `read()` always decodes
   * the whole log, so the offset/length slice would not make a tail cheap.
   */
  async function readSessionUsage(sessionId) {
    const handle = await sessionPersistence.open(sessionId, 'read');
    try {
      const result = await handle.read();
      return extractUsage(result?.events);
    } finally {
      try {
        await handle.close();
      } catch (error) {
        // A close failure must not discard an otherwise valid read.
        logger?.warn?.(`deepseek-harness-statistic: cannot close session ${sessionId}: ${describeError(error)}`);
      }
    }
  }

  async function scan(force) {
    const snapshots = await sessionPersistence.list();
    if (disposed) return;

    // Events appended while this scan runs must stay dirty for the next one.
    const pendingDirty = new Set(dirty);
    dirty.clear();

    const seen = new Set();
    const pendingReads = [];
    let failedThisScan = 0;

    for (const snapshot of snapshots) {
      const id = snapshot?.header?.id;
      if (typeof id !== 'string' || seen.has(id)) continue;
      seen.add(id);

      if (snapshot.formatStatus !== undefined && snapshot.formatStatus !== 'current') {
        // A migration-required log cannot be decoded safely; never keep a
        // stale entry for it.
        cache.delete(id);
        failedThisScan += 1;
        continue;
      }

      const cached = cache.get(id);
      const unchanged = !force
        && !pendingDirty.has(id)
        && cached !== undefined
        && cached.revision === snapshot.revision
        && cached.eventCount === snapshot.eventCount;
      if (unchanged) continue;
      pendingReads.push({ id, revision: snapshot.revision, eventCount: snapshot.eventCount });
    }

    let cursor = 0;
    const readWorker = async () => {
      while (cursor < pendingReads.length) {
        const item = pendingReads[cursor];
        cursor += 1;
        try {
          const entries = await readSessionUsage(item.id);
          cache.set(item.id, {
            revision: item.revision,
            eventCount: item.eventCount,
            entries,
          });
        } catch (error) {
          // One unreadable session must not abort the whole scan.
          cache.delete(item.id);
          failedThisScan += 1;
          logger?.warn?.(`deepseek-harness-statistic: skipping unreadable session ${item.id}: ${describeError(error)}`);
        }
      }
    };
    const workerCount = Math.min(scanConcurrency, pendingReads.length);
    await Promise.all(Array.from({ length: workerCount }, readWorker));

    for (const id of [...cache.keys()]) {
      if (!seen.has(id)) cache.delete(id);
    }

    listedSessions = snapshots.length;
    failedSessions = failedThisScan;
    refresh.finishedAt = Date.now();
    refresh.fullScans += 1;
  }

  function startScan(force) {
    refresh.startedAt = Date.now();
    inflightForced = force;
    const running = scan(force).finally(() => {
      if (inflight === running) {
        inflight = null;
        inflightForced = false;
      }
    });
    inflight = running;
    return running;
  }

  /**
   * Run the scan every caller shares. Concurrent callers dedupe into one pass;
   * a forced caller behind a soft pass waits and then gets its own forced pass.
   */
  async function ensureFresh({ force = false } = {}) {
    while (!disposed) {
      if (inflight) {
        const current = inflight;
        if (!force || inflightForced) return current;
        try {
          await current;
        } catch {
          // A failed soft scan must not swallow a forced retry.
        }
        continue;
      }
      return startScan(force);
    }
    return undefined;
  }

  /** Mark a session for a re-read on the next scan even if its metadata did not change. */
  function noteSessionEvent(sessionId) {
    if (typeof sessionId === 'string' && sessionId) dirty.add(sessionId);
  }

  /** Current overview from the cache, without scanning. */
  function overview() {
    return buildOverview({
      sessions: cache.values(),
      now: Date.now(),
      timezone,
      includeProviders,
      coverage: {
        sessions: listedSessions,
        scanned: cache.size,
        failed: failedSessions,
        scanning: inflight !== null,
      },
      refresh: {
        startedAt: refresh.startedAt,
        finishedAt: refresh.finishedAt,
        fullScans: refresh.fullScans,
      },
    });
  }

  function dispose() {
    disposed = true;
    cache.clear();
    dirty.clear();
  }

  return { ensureFresh, overview, noteSessionEvent, dispose };
}
