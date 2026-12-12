import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { seedDatabase } from '../src/db/seed.js';
import { getCatalog, findGame } from '../src/repositories/catalog.js';
import { librarySelection } from '../src/data/library-selection.js';
import { importPcDataset, referenceGpus } from '../src/services/importers.js';

test('подборка содержит 20 оформленных игр без сетевых запросов и вымышленных FPS', t => {
  const db = openDatabase(':memory:'); t.after(() => db.close()); seedDatabase(db);
  const catalog = getCatalog(db, { limit:24 });
  assert.equal(catalog.total,21); // 20 игр Steam + прежняя Alan Wake 2 без Steam ID.
  assert.equal(catalog.items.filter(game => game.curated).length,20);
  assert.equal(db.prepare('SELECT count(*) n FROM benchmarks').get().n,0);
  assert.equal(getCatalog(db, { featured:true }).total,10);
  for (const [index, selection] of librarySelection.entries()) {
    const game = catalog.items[index];
    assert.equal(game.curated,true); assert.equal(game.genre,selection.genre);
    assert.ok(game.description.length > 60); assert.equal(game.imageType,'store');
    assert.match(game.image,/^https:\/\/[^/]+\.steamstatic\.com\//);
    assert.equal(game.imageSource,`https://store.steampowered.com/app/${selection.steamId}/`);
    assert.ok(game.developers.length); assert.ok(game.publishers.length); assert.ok(game.metadataCheckedAt);
    assert.equal(findGame(db,game.id).slug,game.slug);
  }
  assert.equal(findGame(db,'alan-wake-2').imageType,'placeholder');
  assert.equal(getCatalog(db,{genre:'Стратегия'}).items[0].title,'Sid Meier’s Civilization VI');
  assert.equal(getCatalog(db,{search:'Hades'}).total,1);
});

test('повторное наполнение и импорт FPS сохраняют ID, slug, ссылки и не создают дубли', t => {
  const db = openDatabase(':memory:'); t.after(() => db.close()); seedDatabase(db);
  const original = findGame(db,'the-witcher-3');
  // Ранее импортированный slug должен оставаться доступным после обновления оформления.
  db.prepare('UPDATE games SET slug=? WHERE id=?').run('previous-import-slug',original.id);
  seedDatabase(db);
  const columns = Object.keys(referenceGpus).map(key => 'fps_1080p_high_'+key);
  const fixture = {
    gamesCsv:['name,steam_appid,page_url,'+columns.join(','),'The Witcher 3: Wild Hunt,292030,https://pcgamebenchmarks.com/game/witcher-3,'+columns.map(()=>100).join(',')].join('\n'),
    gpusCsv:['name,type,g3d_mark,page_url',...Object.values(referenceGpus).map(([name,type])=>`${name},${type},1,https://example.com/gpu`)].join('\n'),
    license:'Attribution 4.0 International — TEST ONLY', version:'library-test'
  };
  assert.equal(importPcDataset(db,fixture).inserted,12);
  seedDatabase(db);
  const after = findGame(db,original.id);
  assert.equal(after.id,original.id); assert.equal(after.slug,'previous-import-slug');
  assert.equal(after.imageType,'store');
  assert.equal(importPcDataset(db,fixture).duplicates,12);
  assert.equal(db.prepare('SELECT count(*) n FROM games').get().n,21);
  assert.equal(db.prepare('SELECT count(*) n FROM benchmarks WHERE game_id=?').get(original.id).n,12);
  assert.equal(db.prepare('SELECT count(*) n FROM games WHERE steam_appid=?').get('292030').n,1);
  assert.equal(findGame(db,'control').id,2);
});
