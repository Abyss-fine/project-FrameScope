import { games } from '../../public/assets/js/data/games.js';
import { hardware } from '../../public/assets/js/data/hardware.js';
import { hardwareIdentity, manufacturer } from '../services/normalize.js';
import { seedLibrary } from './library.js';
import { seedCpuReferences } from './cpu-reference.js';
import cpuCatalog from '../data/cpu-catalog.json' with { type: 'json' };
import gpuCatalog from '../data/gpu-catalog.json' with { type: 'json' };
import { gameRequirements, legacyGameKey } from '../data/game-requirements.js';

const steamIds = ['1091500', '870780', null, '1174180', '271590', '990080', '1086940', '1245620', '1551360', '730'];

function seedHardwareCatalog(db) {
  db.prepare('UPDATE processors SET inno_gaming_score=NULL WHERE inno_gaming_score IS NOT NULL').run();
  const setCpuDetails = db.prepare('UPDATE processors SET form_factor=?, inno_gaming_score=? WHERE id=?');
  for (const [name, score] of cpuCatalog.Desktop) {
    setCpuDetails.run('Desktop', score, ensureHardware(db, 'cpu', name));
  }
  for (const name of cpuCatalog.Mobile) {
    setCpuDetails.run('Mobile', null, ensureHardware(db, 'cpu', name));
  }
  const markDesktop = db.prepare("UPDATE processors SET form_factor='Desktop' WHERE id=? AND form_factor IS NULL");
  for (const profile of Object.values(gameRequirements)) {
    for (const tier of [profile.minimum, profile.recommended]) {
      for (const model of tier.cpu) markDesktop.run(ensureHardware(db, 'cpu', model));
      for (const [model] of tier.gpu) ensureHardware(db, 'gpu', model, 'Desktop');
    }
  }
}

export function ensureHardware(db, kind, model, formFactor = '') {
  const table = kind === 'cpu' ? 'processors' : 'graphics_cards';
  const key = hardwareIdentity(model, kind, formFactor);
  const existing = db.prepare(`SELECT id FROM ${table} WHERE identity_key = ?`).get(key);
  if (existing) return existing.id;
  const columns = kind === 'gpu' ? ', form_factor' : '';
  const placeholder = kind === 'gpu' ? ', ?' : '';
  const params = [manufacturer(model), model, key];
  if (kind === 'gpu') params.push(formFactor || null);
  return Number(db.prepare(`INSERT INTO ${table}(manufacturer, model, identity_key${columns}) VALUES (?, ?, ?${placeholder})`).run(...params).lastInsertRowid);
}

export function seedDatabase(db) {
  db.transaction(() => {
    const insert = db.prepare(`INSERT INTO games(name,slug,identity_key,steam_appid,genre,description,release_date,image_url,page_url,edition_note,featured)
      VALUES (@name,@slug,@key,@steam,@genre,@description,@released,@image,@source,@edition,1) ON CONFLICT(identity_key) DO NOTHING`);
    games.forEach((game, index) => insert.run({ name: game.title, slug: game.id,
      key: steamIds[index] ? `steam:${steamIds[index]}` : `seed:${game.id}`, steam: steamIds[index],
      genre: game.genre, description: game.description, released: game.released ?? null,
      image: game.image, source: game.source, edition: game.edition ?? null }));
    hardware.cpu.forEach(model => ensureHardware(db, 'cpu', model));
    hardware.gpu.forEach(model => ensureHardware(db, 'gpu', model, 'Desktop'));
    seedLibrary(db);
    seedCpuReferences(db, ensureHardware);
    seedHardwareCatalog(db);
    for (const [model] of gpuCatalog.desktop) ensureHardware(db, 'gpu', model, 'Desktop');
    for (const model of gpuCatalog.mobile) ensureHardware(db, 'gpu', model, 'Mobile');
    db.prepare('UPDATE games SET name=? WHERE identity_key=? AND name<>?')
      .run(gameRequirements[legacyGameKey].edition, legacyGameKey, gameRequirements[legacyGameKey].edition);
  })();
}
