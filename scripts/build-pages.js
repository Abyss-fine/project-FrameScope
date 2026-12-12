import { cp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { root, publicDirectory } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { seedDatabase } from '../src/db/seed.js';
import { gameDefaults, getCatalog } from '../src/repositories/catalog.js';
import { importPcDataset } from '../src/services/importers.js';

const sourceRevision = '79825655595ee10334908c831fe2cb41dd923703';
const sourceUrl = `https://raw.githubusercontent.com/emilioagustin83/pc-game-fps-dataset/${sourceRevision}/`;
const offline = process.argv.includes('--offline');
const outputDirectory = resolve(root, '_site');

async function readSource(cacheName, sourcePath) {
  if (offline) return readFile(resolve(root, 'data/raw', cacheName), 'utf8');
  const response = await fetch(new URL(sourcePath, sourceUrl), { signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error(`Не удалось загрузить ${sourcePath}: HTTP ${response.status}.`);
  return response.text();
}

const [gamesCsv, gpusCsv, license] = await Promise.all([
  readSource('pc-games.csv', 'data/games.csv'),
  readSource('pc-gpus.csv', 'data/gpus.csv'),
  readSource('pc-license.txt', 'LICENSE')
]);

const db = openDatabase(':memory:');
let catalog;
try {
  seedDatabase(db);
  importPcDataset(db, { gamesCsv, gpusCsv, license, version: sourceRevision });
  catalog = getCatalog(db, { limit: -1 });
} finally {
  db.close();
}

// Общие поля отправляем один раз. В браузере они добавляются к нужным карточкам.
const items = catalog.items.map(({ number, ...game }) => Object.fromEntries(
  Object.entries(game).filter(([key, value]) => !isDeepStrictEqual(value, gameDefaults[key]))
));
const snapshot = { items, genres: catalog.genres, defaults: gameDefaults };

await cp(publicDirectory, outputDirectory, { recursive: true });
await writeFile(resolve(outputDirectory, 'assets/js/data/pages-catalog.json'), JSON.stringify(snapshot));
for (const name of ['index.html', 'catalog.html', 'game.html']) {
  const path = resolve(outputDirectory, name);
  const html = await readFile(path, 'utf8');
  await writeFile(path, html.replace('<html ', '<html data-site-mode="pages" '));
}
console.log(`GitHub Pages: ${items.length} игр, сайт собран в _site/.`);
