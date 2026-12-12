import { gameSearchTerm, normalizeName } from './game-search.js';

export class ApiRequestError extends Error {
  constructor(message, status, data) { super(message); Object.assign(this, {status,data}); }
}

const site = globalThis.document?.documentElement.dataset;
const isPagesSite = site?.siteMode === 'pages';
let pagesCatalog;
let pagesForecast;

async function publishedCatalog(signal) {
  signal?.throwIfAborted();
  const url = new URL('../data/pages-catalog.json', import.meta.url);
  if (site.pagesCatalog) url.searchParams.set('v', site.pagesCatalog);
  pagesCatalog ??= fetch(url, {
    signal: AbortSignal.timeout(20000)
  }).then(response => {
    if (!response.ok) throw new Error('Каталог недоступен');
    return response.json();
  }).catch(() => {
    pagesCatalog = undefined;
    throw new ApiRequestError('Не удалось загрузить каталог. Попробуй ещё раз.', 0);
  });
  const catalog = await pagesCatalog;
  signal?.throwIfAborted();
  return catalog;
}

function completeGame(game, defaults) {
  return { ...defaults, ...game, number: String(game.id).padStart(2, '0') };
}

export async function apiRequest(path, options = {}) {
  let response;
  try {
    response = await fetch('/api' + path, {
      ...options, headers: {'Content-Type':'application/json',...options.headers},
      signal: options.signal ?? AbortSignal.timeout(20000)
    });
  } catch(error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiRequestError('Сервер недоступен или не успел ответить. Запусти npm run dev и открой http://localhost:3000.',0);
  }
  let data;
  try { data = await response.json(); }
  catch { throw new ApiRequestError('Не получен ответ API. Открой сайт через Express (npm run dev), а не Live Server.',response.status); }
  if (!response.ok) throw new ApiRequestError(data.message || 'Ошибка запроса.',response.status,data);
  return data;
}
export async function loadGames(params = {}, signal) {
  if (!isPagesSite) return apiRequest('/games?' + new URLSearchParams(params), { signal });

  const { search = '', genre = '', featured = false, offset = 0, limit = 24 } = params;
  const catalog = await publishedCatalog(signal);
  const term = gameSearchTerm(search);
  const matches = catalog.items.filter(game =>
    (!featured || game.featured) && (!genre || (game.genre ?? catalog.defaults.genre) === genre) &&
    (!term || normalizeName(game.title).includes(term))
  );
  const items = matches.slice(offset, offset + limit).map(game => completeGame(game, catalog.defaults));
  return { items, total: matches.length, offset, limit, genres: catalog.genres };
}

export async function loadGame(id) {
  if (!isPagesSite) return apiRequest('/games/' + encodeURIComponent(id));

  const catalog = await publishedCatalog();
  const key = String(id);
  const numericId = /^\d+$/.test(key) ? Number(key) : null;
  const game = catalog.items.find(item => numericId === null ? item.slug === key : item.id === numericId);
  if (!game) throw new ApiRequestError('Игра не найдена.', 404);
  return completeGame(game, catalog.defaults);
}

export async function loadHardware(kind, { search = '', limit = 25 } = {}, signal) {
  if (!isPagesSite) return apiRequest('/hardware/' + kind + '?' + new URLSearchParams({ search, limit }), { signal });

  const catalog = await publishedCatalog(signal);
  const tokens = normalizeName(search).split(' ').filter(Boolean);
  const items = catalog.hardware[kind].filter(item => {
    const model = normalizeName(item.model);
    return tokens.every(token => model.includes(token));
  }).slice(0, limit);
  return { items };
}

async function runPagesForecast(signal, run) {
  const catalog = await publishedCatalog(signal);
  try {
    pagesForecast ??= import(new URL('../forecast/' + catalog.forecast.engine, import.meta.url))
      .then(({ createForecast }) => createForecast(catalog.forecast))
      .catch(error => {
        pagesForecast = undefined;
        throw error;
      });
    return await run(await pagesForecast);
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof ApiRequestError) throw error;
    if (error.status && error.code) {
      throw new ApiRequestError(error.message, error.status, { code: error.code, ...error.details });
    }
    throw new ApiRequestError('Не удалось загрузить данные для расчёта. Попробуй ещё раз.', 0);
  }
}

export function loadGraphicsSettings(gameId, gpuId, signal) {
  if (isPagesSite) return runPagesForecast(signal, forecast => forecast.settings(gameId, gpuId, signal));
  return apiRequest('/games/' + gameId + '/settings' + (gpuId ? '?gpuId=' + gpuId : ''), { signal });
}

export function requestEstimate(payload, signal) {
  if (!isPagesSite) return apiRequest('/benchmarks/estimate', { method: 'POST', body: JSON.stringify(payload), signal });

  return runPagesForecast(signal, async forecast => {
    const { status, body } = await forecast.estimate(payload, signal);
    if (status === 200) return body;
    throw new ApiRequestError(body.message, status, body);
  });
}
