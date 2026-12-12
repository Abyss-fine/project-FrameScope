// Обновляет только сведения карточек. Не импортирует и не рассчитывает FPS.
import { writeFile, rename } from 'node:fs/promises';
import { librarySelection } from '../src/data/library-selection.js';

const target = new URL('../src/data/library-metadata.json', import.meta.url);
const checkedAt = new Date().toISOString().slice(0, 10);
const items = [];
for (const game of librarySelection) {
  const url = `https://store.steampowered.com/api/appdetails?appids=${game.steamId}&cc=us&l=english`;
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'FrameScope-educational/0.1' } });
  if (!response.ok) throw Error(`Steam ${game.steamId}: HTTP ${response.status}`);
  const record = (await response.json())[game.steamId];
  if (!record?.success || String(record.data?.steam_appid) !== game.steamId) throw Error(`Не подтверждён Steam App ID ${game.steamId}`);
  const data = record.data;
  const image = new URL(data.header_image);
  if (image.protocol !== 'https:' || !image.hostname.endsWith('.steamstatic.com')) throw Error(`Неожиданный адрес изображения: ${game.steamId}`);
  items.push({ steamId:game.steamId, storeTitle:data.name, imageUrl:image.href,
    sourceUrl:`https://store.steampowered.com/app/${game.steamId}/`, checkedAt,
    developers:data.developers ?? [], publishers:data.publishers ?? [] });
  console.log(`Проверено: ${game.title} (${game.steamId})`);
  await new Promise(resolve => setTimeout(resolve, 300));
}
// При ошибке любой страницы прежний проверенный снимок остаётся целым.
await writeFile(new URL(target.href + '.tmp'), JSON.stringify({ items }, null, 2) + '\n', 'utf8');
await rename(new URL(target.href + '.tmp'), target);
console.log(`Снимок обновлён: ${items.length} игр. Примени его командой npm run db:init.`);
