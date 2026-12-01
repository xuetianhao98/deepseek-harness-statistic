/**
 * deepseek-harness-statistic — Host half.
 *
 * Aggregates token usage from the Host's own session logs through the
 * `sessionPersistence` service and serves it to the browser panel under
 * `/statistic/api`. The browser half is `client.js`.
 */
import { registerApi } from './lib/api.js';
import { createUsageStore } from './lib/usage-store.js';

export const inject = ['webServer', 'connection', 'sessionPersistence'];

/** One live refresh after this quiet window follows the first appended message. */
const LIVE_REFRESH_DEBOUNCE_MS = 2_000;

function clampInteger(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

/** Default provider scope: only usage billed to the DeepSeek account. */
const DEFAULT_PROVIDERS = ['deepseek-account'];

/**
 * Provider ids to count. A missing value keeps the DeepSeek-account default;
 * an explicit empty array means "count every provider".
 */
function normalizeProviders(value) {
  if (!Array.isArray(value)) return [...DEFAULT_PROVIDERS];
  return value
    .filter((name) => typeof name === 'string')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
}

/** Clamp the Host config knobs to values that cannot abuse the Host. */
export function normalizeConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    refreshSeconds: clampInteger(source.refreshSeconds, 60, 10, 3600),
    scanConcurrency: clampInteger(source.scanConcurrency, 4, 1, 16),
    warmupDelayMs: clampInteger(source.warmupDelayMs, 1_500, 0, 60_000),
    includeProviders: normalizeProviders(source.includeProviders),
  };
}

export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig);
  const store = createUsageStore({
    sessionPersistence: ctx.sessionPersistence,
    config,
    logger: ctx.logger,
  });

  ctx.effect(
    () => registerApi(ctx, { store, connection: ctx.connection }),
    'deepseek-harness-statistic: browser API',
  );

  ctx.effect(() => {
    const refreshNow = async (reason) => {
      try {
        await store.ensureFresh({});
      } catch (error) {
        ctx.logger?.warn?.(
          `deepseek-harness-statistic: ${reason} refresh failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    };

    // Warm the cache before the first panel opens; the interval keeps the
    // overview current while anything is idle.
    const warmupTimer = setTimeout(() => {
      void refreshNow('warmup');
    }, config.warmupDelayMs);
    const interval = setInterval(() => {
      void refreshNow('periodic');
    }, config.refreshSeconds * 1_000);

    let debounceTimer = null;
    const offSessionEvent = ctx.on('session/event', (session, event) => {
      if (!session || !event || event.type !== 'assistant/message') return;
      store.noteSessionEvent(session.id);
      if (debounceTimer !== null) return;
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void refreshNow('live');
      }, LIVE_REFRESH_DEBOUNCE_MS);
    });

    return () => {
      offSessionEvent?.();
      clearTimeout(warmupTimer);
      clearInterval(interval);
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      store.dispose();
    };
  }, 'deepseek-harness-statistic: cache refresh');
}
