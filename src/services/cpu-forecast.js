import { cpuForecastConfig as config } from '../config/cpu-forecast.js';
import { cpuReferences } from '../repositories/cpu-reference.js';
import { roundedEstimate } from './forecast.js';

export function assessCpu(db,query) {
  const unavailable = reason => ({ method:'not-estimated',considered:false,reason });
  // Нет придуманной корректировки RT/апскейлинга/FG, Linux или указанного другого патча.
  if (query.os !== 'windows' || query.gameVersion || Object.entries(config.modes).some(([key,value]) => query[key] !== value)) {
    return unavailable('CPU-модель доступна только для Windows, Native, RT/FG off без заданного фильтра версии игры.');
  }
  const references = cpuReferences(db,query.gameId,query.cpuId).filter(row => config.allowedScopes.includes(row.scope));
  if (!references.length) return unavailable('Для этой игры нет подходящего CPU-теста.');
  let reference = references.find(row => row.cpu_id === query.cpuId);
  let method = 'game-test',factor = 1;
  if (!reference) {
    const anchors = references.filter(row => row.reference_score > 0 && row.target_score > 0);
    anchors.sort((a,b) => Math.abs(Math.log(a.target_score/a.reference_score))-Math.abs(Math.log(b.target_score/b.reference_score)));
    reference = anchors[0];
    if (!reference) return unavailable('Для выбранного CPU нет ни теста этой игры, ни совместимого игрового индекса.');
    method = 'gaming-index-estimate';factor = reference.target_score/reference.reference_score;
  }
  const limitFps = reference.average_fps*factor;
  if (!Number.isFinite(limitFps) || limitFps <= 0) return unavailable('CPU-основы недостаточно для расчёта.');
  return {
    version:config.version,method,considered:true,limitFps,factor,
    selectedCpuId:query.cpuId,
    selectedCpu:db.prepare('SELECT model FROM processors WHERE id=?').get(query.cpuId).model,
    reference:{ cpuId:reference.cpu_id,cpu:reference.cpu_model,averageFps:reference.average_fps,
      gpu:reference.reference_gpu,settings:reference.settings,scope:reference.scope,
      score:reference.reference_score,targetScore:reference.target_score },
    source:{ id:reference.source_id,name:reference.source_name,url:reference.url,
      publishedAt:reference.published_at,checkedAt:reference.checked_at,rights:reference.rights }
  };
}

export function applyCpuForecast(db,query,result) {
  if (result.status !== 200) return result;
  const body = result.body;
  // В настоящем замере и пересчёте замера CPU уже совпадает. Повторно его не штрафуем.
  if (body.basis.dataType === 'measured') {
    body.cpuAssessment={method:'matched-system',considered:true,reason:'CPU и RAM совпадают с исходной тестовой системой.'};
    return result;
  }
  const assessment=assessCpu(db,query);
  body.cpuAssessment=assessment;
  if (!assessment.considered) {
    body.limitations.push('Влияние CPU не оценено: '+assessment.reason);
    return result;
  }
  const gpuFps=body.averageFps;
  body.gpuMethod=body.method;body.method='cpu-aware';
  // GPU-оценка сама может содержать влияние неизвестного CPU. Это ограничивающая эвристика, не декомпозиция замера.
  body.averageFps=Math.min(gpuFps,roundedEstimate(Math.min(gpuFps,assessment.limitFps)));
  body.cpuConsidered=true;body.ramConsidered=false;body.confidence='low';
  body.onePercentLow=null;body.gpuUsage=null;body.cpuUsage=null;
  assessment.applied=body.averageFps<gpuFps;assessment.gpuEstimateFps=gpuFps;
  const basis = assessment.method==='game-test'
    ? `Для выбранного CPU есть тест этой игры при низких настройках: ${assessment.reference.averageFps} FPS на ${assessment.reference.gpu}.`
    : `Прямого CPU-теста этой игры нет: ${assessment.reference.averageFps} FPS на ${assessment.reference.cpu} × отношение игровых индексов ${Number(assessment.factor.toFixed(3))}.`;
  body.explanation+=` CPU: ${basis} Расчётный ориентир CPU — ≈${roundedEstimate(assessment.limitFps)} FPS; итог — меньшее из него и GPU-оценки (${gpuFps} FPS), с округлением.`;
  body.limitations=body.limitations.filter(note=>note!=='CPU и RAM не учитываются источником.');
  body.limitations.unshift('CPU учтён экспериментально; RAM не моделируется. Результат с другой видеокартой и настройками остаётся прогнозом, даже когда CPU-основа — реальный игровой тест.');
  body.limitations.push('Низкое разрешение/качество в CPU-тесте используются как приближение предела CPU. Различия памяти, сцен, драйверов и патчей не компенсируются. Это не гарантированный предел процессора.');
  body.limitations.push('GPU-оценка источника содержит неизвестную конфигурацию CPU; разделение влияния компонентов не доказано. Модель не прошла независимую калибровку.');
  if (assessment.method==='gaming-index-estimate') body.limitations.push('Сводный игровой индекс перенесён на отдельную игру как допущение; это не измерение выбранного CPU в этой игре. Синтетические рейтинги не используются.');
  return result;
}
