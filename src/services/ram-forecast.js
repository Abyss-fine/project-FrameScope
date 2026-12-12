import { ramReferenceSource as source, ramReferenceTests } from '../data/ram-reference-tests.js';
import { roundedEstimate } from './forecast.js';

export function estimateByRamProfile(query, { game, cpu, gpu }) {
  const { ramProfile, width, height, graphicsPreset, rayTracingMode, upscalingMode, frameGenerationMode } = query;
  if (ramProfile?.type !== 'DDR5' || query.os !== 'windows' || query.gameVersion ||
      [rayTracingMode, upscalingMode, frameGenerationMode].some(mode => mode !== 'off')) return null;

  const resolution = `${width}x${height}`;
  const reference = ramReferenceTests.find(test =>
    test.gameKey === game.identity_key && test.cpuKey === cpu.identity_key && test.gpuKey === gpu.identity_key &&
    test.ramGb === query.ramGb && test.resolution === resolution && test.preset === graphicsPreset &&
    ramProfile.speed >= test.slowSpeed && ramProfile.speed <= test.fastSpeed
  );
  if (!reference) return null;

  const { fastFps, slowFps, fastSpeed, slowSpeed, ramGb } = reference;
  const measuredFactor = slowFps / fastFps;
  // Разницу менее 2% считаем слишком малой для переноса из пробега по игровой сцене.
  const slowFactor = Math.abs(measuredFactor - 1) < 0.02 ? 1 : measuredFactor;
  const weight = (fastSpeed - ramProfile.speed) / (fastSpeed - slowSpeed);
  const factor = 1 + (slowFactor - 1) * weight;
  const cap = game.fps_cap >= Math.max(fastFps, slowFps) ? game.fps_cap : Infinity;
  const averageFps = Math.min(roundedEstimate(fastFps * factor), cap);
  const explanation = slowFactor === 1
    ? 'На этой сборке в обзоре разница среднего FPS между двумя скоростями памяти меньше 2%. Используем коэффициент 1.'
    : 'Основа — замеры этой игры с выбранными CPU, GPU и графическими настройками. Средний FPS пересчитан для указанной скорости памяти.';

  return {
    status: 200,
    body: {
      benchmarkId: null, resultType: 'estimated', dataType: 'estimated', method: 'ram-reference-estimate',
      label: 'Прогноз по тестам памяти', confidence: 'low',
      explanation,
      sourceName: source.name, sourceUrl: source.url, source,
      averageFps, onePercentLow: null, gpuUsage: null, cpuUsage: null,
      cpuConsidered: true, ramConsidered: true, cpuAssessment: { method: 'matched-system' },
      conditions: {
        game: game.name, cpu: cpu.model, cpuId: cpu.id, gpu: gpu.model, formFactor: gpu.form_factor, ramGb,
        resolution, graphicsPreset, rayTracingMode, upscalingMode, frameGenerationMode,
        gameVersion: null, os: query.os, driver: null, measuredAt: null, sampleCount: null, details: null
      },
      basis: { benchmarkId: null, dataType: 'measured', averageFps: fastFps, resolution, graphicsPreset, gameVersion: null, measuredAt: null },
      adjustments: null, matchedRecords: 2, timeSeries: null,
      memoryAssessment: {
        profile: ramProfile.id, status: 'estimated', factor, referenceProfile: `ddr5-${fastSpeed}`,
        referenceFps: fastFps, comparisonProfile: `ddr5-${slowSpeed}`, comparisonFps: slowFps
      },
      limitations: [
        'В обзоре одновременно менялись скорость и задержки памяти. В расчёте используются два профиля целиком.',
        'Промежуточный FPS оценён по прямой между двумя скоростями. При разнице замеров менее 2% берём коэффициент 1.',
        'Результат зависит от игровой сцены, патча и настроек остальных комплектующих.'
      ]
    }
  };
}
