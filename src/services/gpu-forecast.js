import { forecastConfig } from '../config/forecast.js';
import { hardwareIndexes } from '../data/hardware-indexes.js';
import { gpuReferenceEstimates } from '../repositories/benchmarks.js';
import { hardwareIdentity } from './normalize.js';
import { projectFps } from './forecast.js';

// Только явно сверенные модели. Сопоставление индекса сохраняет исходные ID и замеры.
const scoreReferences = {
  'geforce rtx 5080 founders edition|desktop': ['GeForce RTX 5080', 'Desktop', 'https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/rtx-5080/'],
  'radeon r9 290x|desktop': ['Radeon R9 290X', 'Unknown'],
  'radeon r9 290|desktop': ['Radeon R9 290', 'Unknown'],
  'radeon r9 285|desktop': ['Radeon R9 285', 'Unknown'],
  'radeon r9 270|desktop': ['Radeon R9 270', 'Unknown'],
  'radeon r7 265|desktop': ['Radeon HD 7850', 'Desktop', 'https://www.computerbase.de/artikel/grafikkarten/amd-radeon-r7-265-test.2387/seite-4']
};

function gpuScore(db, gpu) {
  if (gpu.g3d_mark > 0) return { score: gpu.g3d_mark, reference: null };
  const reference = scoreReferences[gpu.identity_key];
  if (!reference) return null;
  const [model, formFactor, url] = reference;
  const index = db.prepare('SELECT g3d_mark FROM graphics_cards WHERE identity_key=?')
    .get(hardwareIdentity(model, 'gpu', formFactor));
  if (!(index?.g3d_mark > 0)) return null;
  return { score: index.g3d_mark, reference: { model, formFactor, url: url ?? hardwareIndexes.gpu.url } };
}

function supportsGpuIndex(query) {
  return query.os === 'windows' && !query.gameVersion &&
    [query.rayTracingMode, query.upscalingMode, query.frameGenerationMode].every(mode => mode === 'off') &&
    Object.hasOwn(forecastConfig.resolutions, `${query.width}x${query.height}`) &&
    Object.hasOwn(forecastConfig.presets, query.graphicsPreset);
}

export function estimateByGpuIndex(db, query, gpu) {
  if (!supportsGpuIndex(query)) return null;
  const target = gpuScore(db, gpu);
  if (!target) return { unavailable: 'missing-gpu-score' };
  const anchors = gpuReferenceEstimates(db, query);
  if (!anchors.length) return { unavailable: 'missing-game-estimates' };

  const upperIndex = anchors.findIndex(row => row.gpu_score >= target.score);
  const upper = anchors[upperIndex];
  const exactScore = upper?.gpu_score === target.score;
  let baseFps, row, references, method;
  if (upperIndex > 0 && !exactScore) {
    const lower = anchors[upperIndex - 1];
    const fraction = (target.score - lower.gpu_score) / (upper.gpu_score - lower.gpu_score);
    baseFps = lower.average_fps + (upper.average_fps - lower.average_fps) * fraction;
    row = fraction <= 0.5 ? lower : upper;
    references = [lower, upper];
    method = 'interpolation';
  } else {
    row = upper ?? anchors.at(-1);
    baseFps = row.average_fps * target.score / row.gpu_score;
    references = [row];
    method = exactScore ? 'equal-score' : 'score-ratio';
  }
  const projection = projectFps(row, query, baseFps);
  if (!projection) return null;

  const assessment = {
    method, model: gpu.model, formFactor: gpu.form_factor, score: target.score, scoreReference: target.reference,
    baseFps: Number(baseFps.toFixed(2)),
    index: { name: hardwareIndexes.gpu.name, url: hardwareIndexes.gpu.url },
    references: references.map(anchor => ({
      benchmarkId: anchor.id, gpuId: anchor.gpu_id, model: anchor.gpu_model,
      score: anchor.gpu_score, averageFps: anchor.average_fps
    }))
  };
  return { row, projection, assessment };
}
