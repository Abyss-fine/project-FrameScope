import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { root, publicDirectory } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { seedDatabase } from '../src/db/seed.js';
import { gameDefaults, getCatalog, getHardware } from '../src/repositories/catalog.js';
import { digest, importOpenGpu, importPcDataset } from '../src/services/importers.js';

const sourceRevision = '79825655595ee10334908c831fe2cb41dd923703';
const sourceUrl = `https://raw.githubusercontent.com/emilioagustin83/pc-game-fps-dataset/${sourceRevision}/`;
const offline = process.argv.includes('--offline');
const outputDirectory = resolve(root, '_site');
const forecastDirectory = resolve(outputDirectory, 'assets/js/forecast');
const require = createRequire(import.meta.url);
const openGpuUrl = 'https://opengpubenchmarks.com/api/v1/dashboard.json';

async function readSource(cacheName, url) {
  if (offline) return readFile(resolve(root, 'data/raw', cacheName), 'utf8');
  const response = await fetch(url, { signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error(`Не удалось загрузить ${url}: HTTP ${response.status}.`);
  return response.text();
}

const [gamesCsv, gpusCsv, license, openGpu] = await Promise.all([
  readSource('pc-games.csv', new URL('data/games.csv', sourceUrl)),
  readSource('pc-gpus.csv', new URL('data/gpus.csv', sourceUrl)),
  readSource('pc-license.txt', new URL('LICENSE', sourceUrl)),
  readSource('open-dashboard.json', openGpuUrl).then(JSON.parse).catch(error => {
    console.warn(`Open GPU Benchmarks пропущен: ${error.message}`);
    return null;
  })
]);

await cp(publicDirectory, outputDirectory, { recursive: true });
await mkdir(forecastDirectory, { recursive: true });
const { outputFiles: [bundle] } = await build({
  entryPoints: [resolve(root, 'scripts/pages-forecast.js')],
  bundle: true,
  format: 'esm',
  write: false
});
const wasmPath = require.resolve('sql.js/dist/sql-wasm-browser.wasm');
const wasm = await readFile(wasmPath);
const engine = `forecast-${digest(bundle.contents).slice(0, 16)}.js`;
const wasmName = `sqlite-${digest(wasm).slice(0, 16)}.wasm`;
await Promise.all([
  writeFile(resolve(forecastDirectory, engine), bundle.contents),
  writeFile(resolve(forecastDirectory, wasmName), wasm),
  cp(resolve(dirname(wasmPath), '../LICENSE'), resolve(forecastDirectory, 'sql.js-LICENSE.txt'))
]);

const db = openDatabase(':memory:');
let snapshot;
try {
  seedDatabase(db);
  importPcDataset(db, { gamesCsv, gpusCsv, license, version: 'sha256:' + digest(gamesCsv + '\n' + gpusCsv) });
  if (openGpu) {
    try { importOpenGpu(db, openGpu); }
    catch (error) { console.warn(`Open GPU Benchmarks пропущен: ${error.message}`); }
  }
  const catalog = getCatalog(db, { limit: -1 });
  const hardware = Object.fromEntries(['cpus', 'gpus'].map(kind => [kind, getHardware(db, kind, { limit: -1 })]));

  // Общие поля отправляем один раз. В браузере они добавляются к нужным карточкам.
  const items = catalog.items.map(({ number, ...game }) => Object.fromEntries(
    Object.entries(game).filter(([key, value]) => !isDeepStrictEqual(value, gameDefaults[key]))
  ));
  const forecast = await exportForecastData(db);
  snapshot = { items, genres: catalog.genres, defaults: gameDefaults, hardware, forecast: { engine, wasm: wasmName, ...forecast } };
} finally { db.close(); }

const catalogJSON = JSON.stringify(snapshot);
const catalogVersion = digest(catalogJSON).slice(0, 16);
await writeFile(resolve(outputDirectory, 'assets/js/data/pages-catalog.json'), catalogJSON);
for (const name of ['index.html', 'catalog.html', 'game.html']) {
  const path = resolve(outputDirectory, name);
  const html = await readFile(path, 'utf8');
  await writeFile(path, html.replace('<html ', `<html data-site-mode="pages" data-pages-catalog="${catalogVersion}" `));
}
console.log(`GitHub Pages: ${snapshot.items.length} игр, ${snapshot.hardware.cpus.length} CPU, ${snapshot.hardware.gpus.length} GPU. Сайт собран в _site/.`);

async function exportForecastData(db) {
  // Общие справочники и замеры хранятся в SQLite. Группы модельных оценок
  // подгружаются отдельно, чтобы не скачивать данные всех игр для одного расчёта.
  const groupSize = 100;
  const groups = {};
  const publish = async (label, extension, data) => {
    const bytes = gzipSync(data);
    const name = `${label}-${digest(bytes).slice(0, 16)}.${extension}.gz`;
    await writeFile(resolve(forecastDirectory, name), bytes);
    return name;
  };
  const columns = db.pragma('table_info(benchmarks)').map(column => column.name);
  const gameColumn = columns.indexOf('game_id');
  const readGroup = db.prepare(`SELECT ${columns.join(', ')} FROM benchmarks
    WHERE game_id BETWEEN ? AND ? AND data_type='estimated' ORDER BY game_id, id`).raw();
  const maxId = db.prepare("SELECT max(game_id) AS id FROM benchmarks WHERE data_type='estimated'").get().id;
  if (!maxId) throw new Error('В источнике прогноза GitHub Pages нет оценок FPS.');
  for (let first = 1; first <= maxId; first += groupSize) {
    const rows = readGroup.all(first, first + groupSize - 1);
    if (!rows.length) continue;
    const games = {};
    for (const row of rows) {
      const gameId = row[gameColumn];
      (games[gameId] ??= []).push(row);
    }
    const group = Math.floor((first - 1) / groupSize);
    groups[group] = await publish(`games-${group}`, 'json', JSON.stringify(games));
  }

  db.exec(`DELETE FROM benchmarks WHERE data_type='estimated';
    UPDATE games SET description=NULL,genre=NULL,catalog_metadata_json='{}',image_url=NULL,page_url=NULL,edition_note=NULL;
    VACUUM;`);
  const database = await publish('reference', 'sqlite', db.serialize());
  return { database, columns, groupSize, groups };
}
