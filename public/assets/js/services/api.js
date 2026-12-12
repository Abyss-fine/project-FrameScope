import { gameSearchTerm, normalizeName } from './game-search.js';

export class ApiRequestError extends Error {
  constructor(message, status, data) { super(message); Object.assign(this, {status,data}); }
}

export const isPagesSite = globalThis.document?.documentElement.dataset.siteMode === 'pages';
let pagesCatalog;

async function publishedCatalog(signal) {
  signal?.throwIfAborted();
  pagesCatalog ??= fetch(new URL('../data/pages-catalog.json', import.meta.url), {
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
