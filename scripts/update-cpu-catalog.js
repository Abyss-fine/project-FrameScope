import { readFile, writeFile } from 'node:fs/promises';
import { parse } from 'csv-parse/sync';
import { hardwareIdentity } from '../src/services/normalize.js';

const sources = {
  Desktop: 'https://innoreviews.com/rankings/desktop-cpu/data.csv',
  Mobile: 'https://innoreviews.com/rankings/cpu/data.csv'
};
const cacheFiles = { Desktop: 'inno-cpu-desktop.csv', Mobile: 'inno-cpu-mobile.csv' };
const offline = process.argv.includes('--offline');
const seen = new Set();
const items = {};
for (const [platform, url] of Object.entries(sources)) {
  let csv;
  if (offline) {
    csv = await readFile(new URL('../data/raw/' + cacheFiles[platform], import.meta.url), 'utf8');
  } else {
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Error(`HTTP ${response.status}: ${url}`);
    csv = await response.text();
  }
  const rows = parse(csv, { columns: true, bom: true, skip_empty_lines: true });
  const required = ['name', 'brand', ...(platform === 'Desktop' ? ['score_gaming'] : [])];
  if (!rows.length || !required.every(key => Object.hasOwn(rows[0], key))) {
    throw Error(`Изменилась схема каталога: ${url}`);
  }
  const models = [];
  for (const row of rows) {
    if (!['Intel', 'AMD'].includes(row.brand)) continue;
    const model = row.name.trim();
    const key = hardwareIdentity(model, 'cpu');
    const score = row.score_gaming?.trim() ? Number(row.score_gaming) : null;
    if (!model.startsWith(row.brand + ' ') || seen.has(key) ||
      (platform === 'Desktop' && score !== null && !(score > 0 && score <= 100))) {
      throw Error(`Проверь модель или балл в каталоге: ${model}`);
    }
    seen.add(key);
    models.push(platform === 'Desktop' ? [model, score] : model);
  }
  if (!models.length) throw Error(`Нет процессоров AMD и Intel: ${url}`);
  items[platform] = models;
}

const metadata = {
  name: 'InnoReviews', url: 'https://innoreviews.com/data', license: 'CC BY 4.0',
  checkedAt: new Date().toISOString().slice(0, 10), sources
};
const formatted = Object.entries(items).map(([platform, models]) =>
  `  "${platform}": [\n${models.map(model => '    ' + JSON.stringify(model)).join(',\n')}\n  ]`);
await writeFile(new URL('../src/data/cpu-catalog.json', import.meta.url),
  `{\n  "source": ${JSON.stringify(metadata)},\n${formatted.join(',\n')}\n}\n`);
console.log(`InnoReviews: ${items.Desktop.length} настольных и ${items.Mobile.length} мобильных CPU`);
