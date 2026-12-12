import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { openDatabase } from '../src/db/database.js';
import { seedDatabase } from '../src/db/seed.js';
import { importLegacyPilot } from '../src/services/import-gta.js';
import { legacyPilot as pilot } from '../src/data/gta-legacy-pilot.js';

const cache = new URL('../data/raw/', import.meta.url);
const offline = process.argv.includes('--offline');
const filenames = ['gta-2015-gpu.html', 'gta-2015-cpu.html'];
const documents = await Promise.all([pilot.gpuUrl, pilot.cpuUrl].map(async (url, index) => {
  if (offline) return readFile(new URL(filenames[index], cache), 'utf8');
  const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw Error(`HTTP ${response.status}: ${url}`);
  return response.text();
}));

const db = openDatabase();
try {
  seedDatabase(db);
  const result = importLegacyPilot(db, { gpuHtml: documents[0], cpuHtml: documents[1] });
  if (!offline) {
    await mkdir(cache, { recursive: true });
    await Promise.all(documents.map((html, index) => writeFile(new URL(filenames[index], cache), html)));
  }
  console.log(JSON.stringify(result, null, 2));
} finally {
  db.close();
}
