export function cpuReferences(db, gameId, cpuId) {
  const sources = `SELECT t.*,s.name AS source_name,s.url,s.published_at,s.checked_at,s.rights,s.reference_gpu,
    p.model AS cpu_model,r.score AS reference_score,target.score AS target_score
    FROM cpu_game_tests t JOIN cpu_reference_sources s ON s.id=t.source_id
    JOIN processors p ON p.id=t.cpu_id
    LEFT JOIN cpu_gaming_scores r ON r.cpu_id=t.cpu_id AND r.source_id=t.source_id
    LEFT JOIN cpu_gaming_scores target ON target.cpu_id=? AND target.source_id=t.source_id
    WHERE t.game_id=? ORDER BY s.published_at DESC,t.cpu_id`;
  return db.prepare(sources).all(cpuId,gameId);
}
