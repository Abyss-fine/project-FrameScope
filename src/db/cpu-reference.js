import snapshot from '../data/cpu-reference-tests.json' with { type: 'json' };

export function seedCpuReferences(db, ensureHardware) {
  const source = snapshot.source;
  db.prepare(`INSERT INTO cpu_reference_sources(id,name,url,published_at,checked_at,rights,reference_gpu,scope)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
    .run(source.id,source.name,source.url,source.publishedAt,source.checkedAt,source.rights,source.referenceGpu,source.scope);
  const cpuIds = new Map();
  const scoreInsert = db.prepare('INSERT INTO cpu_gaming_scores(cpu_id,source_id,score) VALUES (?,?,?) ON CONFLICT(cpu_id,source_id) DO NOTHING');
  for (const [name,score] of snapshot.gamingScores) {
    const id = ensureHardware(db,'cpu',name);cpuIds.set(name,id);
    scoreInsert.run(id,source.id,score);
  }
  const insert = db.prepare(`INSERT INTO cpu_game_tests(game_id,cpu_id,source_id,average_fps,settings,scope)
    VALUES (?,?,?,?,?,?) ON CONFLICT(game_id,cpu_id,source_id) DO NOTHING`);
  for (const game of snapshot.games) {
    const row = db.prepare('SELECT id FROM games WHERE identity_key=?').get('steam:'+game.steamId);
    // Не создаём новую игру по похожему имени; после основного импорта seed применится при запуске сервера.
    if (!row) continue;
    for (const [name,fps] of game.rows) {
      const cpuId = cpuIds.get(name);
      if (!cpuId || !Number.isFinite(fps) || fps <= 0) throw Error('Некорректный CPU-снимок');
      insert.run(row.id,cpuId,source.id,fps,game.settings,game.scope);
    }
  }
}
