import { legacyGameKey } from '../data/game-requirements.js';
import { legacyPilot as pilot } from '../data/gta-legacy-pilot.js';

const benchmarkRows = `SELECT b.*, s.name AS source_name, s.url AS dataset_url, s.license, s.dataset_version,
    c.model AS cpu_model, gpu.model AS gpu_model, gpu.form_factor, gpu.g3d_mark AS gpu_score,
    g.name AS game_name, g.fps_cap AS game_fps_cap
    FROM benchmarks b JOIN benchmark_sources s ON s.id=b.source_id
    JOIN games g ON g.id=b.game_id JOIN graphics_cards gpu ON gpu.id=b.gpu_id
    LEFT JOIN processors c ON c.id=b.cpu_id`;
const catalogConditions = `s.name='PCGameBenchmarks' AND b.data_type='estimated'
    AND b.resolution_width=1920 AND b.resolution_height=1080 AND b.graphics_preset='high'
    AND b.ray_tracing_mode='off' AND b.upscaling_mode='off' AND b.frame_generation_mode='off' AND gpu.g3d_mark>0`;

function findRows(db, query, exact) {
  return db.prepare(`${benchmarkRows}
    WHERE b.game_id=? AND b.gpu_id=? ${exact?'AND b.resolution_width=? AND b.resolution_height=? AND b.graphics_preset=?':''}
    ORDER BY CASE b.data_type WHEN 'measured' THEN 0 ELSE 1 END,
      b.measured_at DESC, b.imported_at DESC, b.id DESC`).all(...(exact?[query.gameId,query.gpuId,query.width,query.height,query.graphicsPreset]:[query.gameId,query.gpuId]));
}

export const findCandidates=(db,query)=>findRows(db,query,true);
export const findNearbyCandidates=(db,query)=>findRows(db,query,false);

export function hasGpuReferenceEstimates(db, gameId) {
  return Boolean(db.prepare(`SELECT 1 FROM benchmarks b JOIN benchmark_sources s ON s.id=b.source_id
    JOIN graphics_cards gpu ON gpu.id=b.gpu_id WHERE b.game_id=? AND ${catalogConditions} LIMIT 1`).get(gameId));
}

export function gpuReferenceEstimates(db, { gameId, gpuId }) {
  const rows = db.prepare(`${benchmarkRows}
    WHERE b.game_id=? AND b.gpu_id<>? AND ${catalogConditions}
    ORDER BY b.source_id DESC, gpu.g3d_mark, b.id DESC`).all(gameId, gpuId);
  const sourceId = rows[0]?.source_id;
  return rows.filter(row => row.source_id === sourceId);
}

export function legacyPilotRows(db) {
  return db.prepare(`SELECT b.*, json_extract(b.conditions_json,'$.series') AS series,
    s.name AS source_name, s.url AS dataset_url, s.license, s.dataset_version,
    c.model AS cpu_model, c.manufacturer AS cpu_brand, c.inno_gaming_score AS cpu_score,
    gpu.model AS gpu_model, gpu.manufacturer AS gpu_brand, gpu.g3d_mark AS gpu_score, gpu.identity_key AS gpu_key, gpu.form_factor
    FROM benchmarks b JOIN benchmark_sources s ON s.id=b.source_id
    JOIN games g ON g.id=b.game_id JOIN graphics_cards gpu ON gpu.id=b.gpu_id
    JOIN processors c ON c.id=b.cpu_id
    WHERE g.identity_key=? AND b.graphics_preset=? AND s.id=(
      SELECT id FROM benchmark_sources WHERE name=? AND dataset_version LIKE 'gta-legacy-2015:%'
      AND data_type='measured' ORDER BY id DESC LIMIT 1
    )
    ORDER BY series DESC, b.id`).all(legacyGameKey, pilot.preset, pilot.sourceName);
}

export function availability(db, { gameId, gpuId, limit = 100, offset = 0 } = {}) {
  const params = [];
  const filters = [];
  if (gameId !== undefined) { filters.push('b.game_id=?'); params.push(gameId); }
  if (gpuId !== undefined) { filters.push('b.gpu_id=?'); params.push(gpuId); }
  const where = filters.length ? ' WHERE ' + filters.join(' AND ') : '';
  const from = ` FROM benchmarks b JOIN games g ON g.id=b.game_id JOIN graphics_cards gpu ON gpu.id=b.gpu_id
    LEFT JOIN processors cpu ON cpu.id=b.cpu_id`;
  const columns = `b.game_id AS gameId, g.name AS game, b.gpu_id AS gpuId, gpu.model AS gpu,
    b.cpu_id AS cpuId, cpu.model AS cpu, b.ram_gb AS ramGb,
    b.resolution_width || 'x' || b.resolution_height AS resolution, b.graphics_preset AS graphicsPreset,
    b.ray_tracing_mode AS rayTracingMode, b.upscaling_mode AS upscalingMode,
    b.frame_generation_mode AS frameGenerationMode, b.data_type AS dataType, b.game_version AS gameVersion, b.os`;
  const total = db.prepare(`SELECT count(*) AS total FROM (SELECT DISTINCT ${columns}${from}${where})`).get(...params).total;
  const items = db.prepare(`SELECT DISTINCT ${columns}${from}${where} ORDER BY b.data_type DESC, b.game_id, b.gpu_id, b.resolution_width, b.graphics_preset LIMIT ? OFFSET ?`).all(...params, limit, offset);
  return { items, total, limit, offset };
}
