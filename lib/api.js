/**
 * Read-only HTTP surface for the token-usage panel.
 *
 * Mounted under /statistic/api by the Host. The browser only ever reads; every
 * response is `no-store` JSON and the caller goes through the connection's
 * Host/Origin/auth rejection fence first, exactly like the other plugin APIs.
 */
const API_PREFIX = '/statistic/api';
const PLUGIN_NAME = 'deepseek-harness-statistic';
const ERROR_CODE = 'STATISTIC_ERROR';

function sendJson(res, status, value) {
  const body = `${JSON.stringify(value)}\n`;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function errorBody(message) {
  return { ok: false, error: { code: ERROR_CODE, message } };
}

function failure(res, error) {
  sendJson(res, 500, errorBody(error instanceof Error ? error.message : String(error)));
}

/** `?refresh=1` (and its usual spellings) forces a full re-read. */
function wantsRefresh(searchParams) {
  const value = searchParams.get('refresh');
  return value !== null && value !== '' && value !== '0' && value !== 'false';
}

async function dispatch({ req, res, url, store }) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(res, 405, errorBody('Method not allowed'));
    return;
  }

  const segments = url.pathname.slice(API_PREFIX.length).split('/').filter(Boolean);

  if (segments.length === 1 && segments[0] === 'health') {
    sendJson(res, 200, { ok: true, name: PLUGIN_NAME });
    return;
  }

  if (segments.length === 1 && segments[0] === 'overview') {
    await store.ensureFresh({ force: wantsRefresh(url.searchParams) });
    sendJson(res, 200, store.overview());
    return;
  }

  sendJson(res, 404, errorBody(`Unknown route: ${url.pathname}`));
}

/**
 * Register the API route. Returns a disposer for the owning effect.
 */
export function registerApi(ctx, { store, connection }) {
  return ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler(req, res) {
      void (async () => {
        try {
          const rejection = connection.requestRejection({ headers: req.headers });
          if (rejection !== undefined) {
            sendJson(res, rejection, errorBody(
              rejection === 401 ? 'Authentication required' : 'Forbidden request origin',
            ));
            return;
          }
          const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
          await dispatch({ req, res, url, store });
        } catch (error) {
          if (!res.writableEnded) failure(res, error);
          ctx.logger?.warn?.(`deepseek-harness-statistic API error: ${error instanceof Error ? error.message : String(error)}`);
        }
      })();
    },
  });
}
