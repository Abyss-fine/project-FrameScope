import { normalizeName } from '../services/normalize.js';
import { curatedGpuKeys } from '../data/gpu-catalog.js';
import { gameSearchTerm } from '../../public/assets/js/services/game-search.js';

const placeholder = 'assets/images/city-library.svg';
export const gameDefaults = {
  genre: 'Жанр не указан',
  description: 'Описание пока не добавлено. Открой страницу источника для информации об игре.',
  released: null, releaseLabel: 'Проверенная дата релиза',
  image: placeholder, imageFallback: placeholder, imageType: 'placeholder', imageSource: null,
  curated: false, featured: false, developers: [], publishers: [], metadataCheckedAt: null, edition: null
};

export function gameDto(row) {
  const metadata = JSON.parse(row.catalog_metadata_json ?? '{}');
  return { ...gameDefaults, id: row.id, slug: row.slug, title: row.name, genre: row.genre ?? gameDefaults.genre,
    description: row.description ?? gameDefaults.description,
    released: row.release_date,
    image: row.image_url ?? placeholder, source: metadata.sourceUrl ?? row.page_url,
    imageType: metadata.imageUrl ? 'store' : gameDefaults.imageType, imageSource: metadata.imageUrl ? metadata.sourceUrl : null,
    curated: row.library_rank != null,
    developers: metadata.developers ?? [], publishers: metadata.publishers ?? [], metadataCheckedAt: metadata.checkedAt ?? null,
    edition: row.edition_note, number: String(row.id).padStart(2, '0'), featured: Boolean(row.featured) };
}

export function findGame(db, idOrSlug) {
  const row = /^\d+$/.test(String(idOrSlug))
    ? db.prepare('SELECT * FROM games WHERE id=?').get(Number(idOrSlug))
    : db.prepare('SELECT * FROM games WHERE slug=?').get(idOrSlug);
  return row ? gameDto(row) : null;
}

export function getCatalog(db, { search = '', genre = '', featured = false, limit = 24, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (search) {
    where.push('instr(normalize_name(name), ?) > 0');
    params.push(gameSearchTerm(search));
  }
  if (genre) { where.push('coalesce(genre, ?) = ?'); params.push('Жанр не указан', genre); }
  if (featured) where.push('featured=1');
  const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT count(*) AS total FROM games' + clause).get(...params).total;
  const items = db.prepare('SELECT * FROM games' + clause + ' ORDER BY library_rank IS NULL, library_rank, featured DESC, id LIMIT ? OFFSET ?').all(...params, limit, offset).map(gameDto);
  const genres = db.prepare("SELECT DISTINCT coalesce(genre, 'Жанр не указан') AS genre FROM games ORDER BY genre").all().map(row => row.genre);
  return { items, total, limit, offset, genres };
}

export function getHardware(db, kind, { search = '', limit = 2000, offset = 0 } = {}) {
  const table = kind === 'cpus' ? 'processors' : 'graphics_cards';
  const tokens = normalizeName(search).split(' ').filter(Boolean);
  const filters = tokens.map(() => 'instr(normalize_name(model), ?) > 0');
  const params = [...tokens];
  if (kind === 'gpus') {
    filters.push(`(identity_key IN (${curatedGpuKeys.map(() => '?').join(',')})
      OR EXISTS(SELECT 1 FROM benchmarks WHERE gpu_id=graphics_cards.id AND data_type='measured'))`);
    params.push(...curatedGpuKeys);
  }
  const where = filters.length ? ' WHERE ' + filters.join(' AND ') : '';
  return db.prepare(`SELECT id,manufacturer,model,form_factor,
    EXISTS(SELECT 1 FROM benchmarks WHERE ${kind === 'gpus' ? 'gpu_id' : 'cpu_id'}=${table}.id) AS has_benchmarks
    FROM ${table}${where} ORDER BY has_benchmarks DESC, model, id LIMIT ? OFFSET ?`).all(...params, limit, offset).map(row => ({ ...row, hasBenchmarks: Boolean(row.has_benchmarks) }));
}
