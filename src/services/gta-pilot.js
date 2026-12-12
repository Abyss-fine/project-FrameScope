import { legacyPilot as pilot } from '../data/gta-legacy-pilot.js';
import { legacyGameKey, gameRequirements } from '../data/game-requirements.js';
import { legacyPilotRows } from '../repositories/benchmarks.js';
import { hardwareIndexes } from '../data/hardware-indexes.js';
import { desktopGpuIndex, desktopGpuScores } from '../data/gpu-catalog.js';
import { forecastConfig } from '../config/forecast.js';
import { roundedEstimate } from './forecast.js';

const maxScoreRatio = 1.35;

export function interpolateSeries(rows, kind, component, index = hardwareIndexes[kind]) {
  const scoreColumn = kind + '_score';
  const { field, name, url } = index;
  const independent = index === desktopGpuIndex;
  const score = independent ? desktopGpuScores.get(component.identity_key) : component[field];
  if (component.form_factor !== 'Desktop' || !(score > 0)) return null;
  const candidates = rows.filter(row => row[kind + '_brand'] === component.manufacturer && row[kind + '_id'] !== component.id)
    .map(row => ({ row, score: independent ? desktopGpuScores.get(row.gpu_key) : row[scoreColumn] }))
    .filter(candidate => candidate.score >= score / maxScoreRatio && candidate.score <= score * maxScoreRatio);
  const below = candidates.filter(candidate => candidate.score < score).sort((a, b) => b.score - a.score)[0];
  const above = candidates.filter(candidate => candidate.score > score).sort((a, b) => a.score - b.score)[0];
  if (!below || !above) return null;
  // Индекс определяет положение между замерами. FPS берётся из самой игры.
  const fraction = (score - below.score) / (above.score - below.score);
  return {
    mode: 'interpolation', component: kind,
    averageFps: below.row.average_fps + (above.row.average_fps - below.row.average_fps) * fraction,
    runs: [below.row, above.row], nearest: fraction <= 0.5 ? below.row : above.row,
    index: { name, url, field, target: score, lower: below.score, upper: above.score }
  };
}

function forecastFromRuns(rows, cpu, gpu) {
  const exact = rows.filter(row => row.cpu_id === cpu.id && row.gpu_id === gpu.id);
  if (exact.length) return { mode: 'direct', averageFps: exact[0].average_fps, runs: exact };

  const cpuSeries = rows.filter(row => row.series === 'cpu');
  const gpuSeries = rows.filter(row => row.series === 'gpu');
  const matchingCpu = gpuSeries.filter(row => row.cpu_id === cpu.id);
  const matchingGpu = cpuSeries.filter(row => row.gpu_id === gpu.id);
  if (matchingCpu.length) {
    return interpolateSeries(matchingCpu, 'gpu', gpu, desktopGpuIndex) ?? interpolateSeries(matchingCpu, 'gpu', gpu);
  }
  if (matchingGpu.length) return interpolateSeries(matchingGpu, 'cpu', cpu);

  // Для двух замен нужны оба замера со сменой одного компонента и общий стенд.
  const cpuRun = cpuSeries.find(row => row.cpu_id === cpu.id);
  const gpuRun = gpuSeries.find(row => row.gpu_id === gpu.id);
  if (!cpuRun || !gpuRun) return null;
  const cpuAnchor = cpuSeries.find(row => row.cpu_id === gpuRun.cpu_id);
  const gpuAnchor = gpuSeries.find(row => row.gpu_id === cpuRun.gpu_id);
  if (!cpuAnchor || !gpuAnchor || gpuRun.gpu_brand !== cpuRun.gpu_brand ||
      Math.abs(cpuAnchor.average_fps - gpuAnchor.average_fps) / gpuAnchor.average_fps > 0.05) return null;
  return {
    mode: 'combined',
    averageFps: Math.min(cpuRun.average_fps, gpuRun.average_fps),
    runs: [cpuRun, gpuRun], sharedRuns: [cpuAnchor, gpuAnchor]
  };
}

function describeRun(row) {
  const details = JSON.parse(row.conditions_json);
  return {
    benchmarkId: row.id, series: row.series, cpu: row.cpu_model, gpu: row.gpu_model, ramGb: row.ram_gb,
    averageFps: row.average_fps, sourceUrl: row.source_url, details
  };
}

function historicalResponse(result, query, cpu, gpu, resolutionFactor) {
  const [basis] = result.runs;
  const projected = resolutionFactor !== null;
  const approximatePreset = query.graphicsPreset === pilot.approximatePreset;
  const ramMatches = query.ramGb === basis.ram_gb;
  const hardwareMatches = result.mode === 'direct' && ramMatches;
  const measured = query.graphicsPreset === pilot.preset && hardwareMatches && !projected;
  const confidence = measured ? 'high' : hardwareMatches && !projected ? 'medium' : 'low';
  const resolution = `${query.width}x${query.height}`;
  const basisResolution = `${basis.resolution_width}x${basis.resolution_height}`;
  const limitations = ['Результат относится к тестовой сцене GTA V Update 2 из обзора 2015 года. Современным патчам, GTA Online и Enhanced нужны свои тесты.'];
  if (!ramMatches) limitations.push(`В обзоре было ${basis.ram_gb} ГБ. Разницу до ${query.ramGb} ГБ модель оставляет без поправки к FPS.`);
  const component = result.component === 'cpu' ? 'процессора' : 'видеокарты';
  const hardwareExplanation = {
    direct: projected ? `Замер в QHD сделан с теми же моделями CPU и GPU и ${basis.ram_gb} ГБ памяти.`
      : ramMatches ? 'Процессор, видеокарта, объём памяти и разрешение совпадают с тестом.'
      : `Есть замер с теми же моделями CPU и GPU в этом разрешении и с ${basis.ram_gb} ГБ памяти.`,
    interpolation: `Оценка между двумя замерами с близкими по индексу моделями ${component} при одинаковых игровых настройках.`,
    combined: 'CPU и GPU есть в двух сериях на общем стенде. Берём меньший FPS из двух тестов как грубый ориентир для этой пары.'
  }[result.mode];
  let explanation = approximatePreset
    ? hardwareExplanation + ' Для «Высокого» ориентиром служат настройки обзора 2015 года с очень высокими текстурами и стандартным качеством травы.'
    : hardwareExplanation;
  if (approximatePreset) limitations.push('Качество графики из обзора используется как приближение для «Высокого».');
  if (projected) {
    const factorLabel = resolutionFactor.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
    const origin = result.mode === 'direct' ? 'замер' : 'оценку по соседним тестам';
    explanation += ` Для 4K используем ${origin} в QHD (${Math.round(result.averageFps)} FPS) с коэффициентом около ${factorLabel}.`;
    limitations.push('Коэффициент переноса на 4K пока не проверен замерами этой серии. Возможный рост нагрузки на видеопамять учитывай отдельно.');
  }
  if (result.mode === 'combined') limitations.push('Связка двух замен пока проверена только по отдельным тестам компонентов. Их совместная работа может давать другой FPS.');
  return {
    benchmarkId: basis.id, resultType: measured ? 'measured' : 'estimated', dataType: measured ? 'measured' : 'estimated',
    method: measured ? 'historical-benchmark' : projected || approximatePreset ? 'historical-estimate' : 'neighbor-benchmark',
    label: measured ? 'Исторический замер · 2015' : 'Прогноз по тестам · 2015',
    confidence, explanation, limitations,
    sourceName: pilot.sourceName, sourceUrl: basis.source_url,
    averageFps: projected ? roundedEstimate(result.averageFps * resolutionFactor) : Math.round(result.averageFps),
    onePercentLow: null, gpuUsage: null, cpuUsage: null,
    cpuConsidered: true, ramConsidered: ramMatches,
    cpuAssessment: { method: result.mode === 'direct' ? 'matched-system' : 'gta-neighbors' },
    source: { name: pilot.sourceName, url: basis.source_url, datasetUrl: basis.dataset_url, license: basis.license, datasetVersion: basis.dataset_version },
    conditions: {
      game: gameRequirements[legacyGameKey].edition, cpu: cpu.model, cpuId: cpu.id, gpu: gpu.model, formFactor: gpu.form_factor,
      ramGb: query.ramGb, resolution, graphicsPreset: query.graphicsPreset, rayTracingMode: 'off', upscalingMode: 'off',
      frameGenerationMode: 'off', gameVersion: pilot.version, os: basis.os, driver: measured ? basis.driver : null,
      details: measured ? JSON.parse(basis.conditions_json) : null, measuredAt: basis.measured_at, sampleCount: basis.sample_count
    },
    basis: { benchmarkId: basis.id, dataType: 'measured', averageFps: basis.average_fps, resolution: basisResolution,
      graphicsPreset: pilot.preset, gameVersion: pilot.version, measuredAt: basis.measured_at },
    pilot: {
      publishedAt: pilot.publishedAt, mode: result.mode, component: result.component ?? null,
      runs: result.runs.map(describeRun), sharedRuns: result.sharedRuns?.map(describeRun) ?? [], index: result.index ?? null
    },
    adjustments: projected ? { version: forecastConfig.version, factors: { resolution: resolutionFactor, preset: 1 }, limits: [] } : null,
    matchedRecords: result.runs.length, timeSeries: null
  };
}

export function estimateLegacyPilot(db, query, { game, cpu, gpu }) {
  function insufficient(message) {
    return { status: 404, body: { code: 'INSUFFICIENT_DATA', message, alternatives: [], alternativesTotal: 0, assumptions: [] } };
  }
  if (game.identity_key !== legacyGameKey) return insufficient('Профиль Overclockers 2015 относится к GTA V Legacy.');
  if (query.ramGb < pilot.ramGb) return insufficient('В тестах Overclockers было 8 ГБ. Для выбранного объёма памяти замеров в этой серии нет.');
  if (query.os !== 'windows' || (query.gameVersion && query.gameVersion !== pilot.version) ||
      [query.rayTracingMode, query.upscalingMode, query.frameGenerationMode].some(mode => mode !== 'off')) {
    return insufficient('У этой серии фиксированные условия: GTA V Update 2, Windows, исходное разрешение без RT и генерации кадров.');
  }
  const imported = legacyPilotRows(db);
  if (!imported.length) return insufficient('Замеры Overclockers ещё не загружены. Для локального импорта выполни npm.cmd run pilot:gta.');
  const requestedRows = imported.filter(row => row.resolution_width === query.width && row.resolution_height === query.height);
  let result = forecastFromRuns(requestedRows, cpu, gpu);
  let resolutionFactor = null;
  if (!result && query.width === 3840 && query.height === 2160) {
    const qhdRows = imported.filter(row => row.resolution_width === 2560 && row.resolution_height === 1440);
    result = forecastFromRuns(qhdRows, cpu, gpu);
    resolutionFactor = forecastConfig.resolutions['3840x2160'] / forecastConfig.resolutions['2560x1440'];
    if (!result) return insufficient('В обзоре нет сопоставимого теста в QHD для прогноза в 4K. Выбери качество «Высокое», чтобы получить общий прогноз для этого железа.');
  }
  if (!requestedRows.length && !result) return insufficient('В профиле Overclockers есть замеры 1920 × 1080 и 2560 × 1440.');
  if (!result) return insufficient('В обзоре нет сопоставимого теста этой сборки. Выбери качество «Высокое», чтобы получить общий прогноз для этого железа.');
  return { status: 200, body: historicalResponse(result, query, cpu, gpu, resolutionFactor) };
}
