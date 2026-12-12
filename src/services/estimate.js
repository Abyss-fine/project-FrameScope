import { ApiError, validateEstimate } from './validation.js';
import { findCandidates, findNearbyCandidates, availability } from '../repositories/benchmarks.js';
import { resolveGraphicsRequest } from './graphics-settings.js';
import { projectFps, roundedEstimate } from './forecast.js';
import { applyCpuForecast } from './cpu-forecast.js';
import { legacyPilot } from '../data/gta-legacy-pilot.js';
import { legacyGameKey } from '../data/game-requirements.js';
import { estimateLegacyPilot } from './gta-pilot.js';
import { assessRequirements } from './requirements.js';
import { estimateByGpuIndex } from './gpu-forecast.js';
import { hardwareIndexes } from '../data/hardware-indexes.js';
import { estimateByRamProfile } from './ram-forecast.js';

function compatible(row,query){
  if(row.ray_tracing_mode!==query.rayTracingMode||row.upscaling_mode!==query.upscalingMode||row.frame_generation_mode!==query.frameGenerationMode)return false;
  if(query.gameVersion&&row.game_version!==query.gameVersion)return false;
  if(row.data_type==='estimated')return true;
  return row.cpu_id===query.cpuId&&row.ram_gb===query.ramGb&&row.os===query.os;
}

function responseFor(row,query,{projection=null,matchedRecords=1,gpuAssessment=null}={}){
  const measured=row.data_type==='measured'&&!projection;
  const confidence=projection?'low':measured?([row.ray_tracing_mode,row.upscaling_mode,row.frame_generation_mode].some(value=>value===null)?'medium':'high'):'medium';
  const fromResolution=`${row.resolution_width}x${row.resolution_height}`;
  const limitation=row.data_type==='estimated'?'CPU и RAM не учитываются источником.':'CPU и RAM совпадают с тестовой системой; их влияние отдельно не моделируется.';
  let explanation=measured?'Найден замер для выбранных условий. Результат относится к тестовой системе.':projection?
    `Основа: ${row.game_name}, ${row.gpu_model}, ${projection.from.resolution}, ${projection.from.graphicsPreset}, ${projection.from.averageFps} FPS. Коэффициенты: разрешение ×${Number(projection.factors.resolution.toFixed(3))}, качество ×${Number(projection.factors.preset.toFixed(3))}. Это некалиброванная эвристика FrameScope.`:
    'Оценка из датасета для выбранных игры, GPU и настроек; округлена для отображения.';
  if (gpuAssessment) {
    const models = gpuAssessment.references.map(reference => reference.model).join(' и ');
    const comparison = gpuAssessment.method === 'interpolation' ? `Оценка между ${models}` : `Оценка на основе ${models}`;
    explanation = `${comparison} по индексу G3D Mark для ${gpuAssessment.model}. Исходный ориентир в Full HD на высоких — ≈${roundedEstimate(gpuAssessment.baseFps)} FPS.`;
    if (projection.factors.resolution !== 1 || projection.factors.preset !== 1) {
      explanation += ` Затем учитываем разрешение (×${Number(projection.factors.resolution.toFixed(3))}) и качество (×${Number(projection.factors.preset.toFixed(3))}).`;
    }
  }
  if(projection?.appliedLimits.length)explanation+=' Учтён предел: '+projection.appliedLimits.map(limit=>`${limit.value} FPS (${limit.type==='game-cap'?'лимит игры из источника':'потолок исходной модели'})`).join(', ')+'.';
  const limitations=[limitation];
  if (gpuAssessment) {
    limitations.push('G3D Mark сравнивает производительность видеокарт в общем тесте. Отличия видеопамяти, драйверов и лимитов мощности конкретных моделей могут менять игровой FPS.');
    if (gpuAssessment.method === 'score-ratio') limitations.push('FPS перенесён с ближайшей опорной карты по отношению индексов. Такой перенос вне диапазона двух опор особенно приблизителен.');
    if (gpuAssessment.scoreReference) limitations.push(`Для выбранной модели использован справочный индекс ${gpuAssessment.scoreReference.model}.`);
  }
  if(!measured)limitations.push('Ориентировочное значение, не измерение и не гарантия FPS. Уверенность — условная оценка качества основы, не вероятность ошибки.');
  else limitations.push('Даже совпадение основных параметров не гарантирует такой FPS на другом ПК.');
  if(projection)limitations.push('Пересчитываются только разрешение и обычный пресет. Влияние RT, апскейлинга и генерации кадров не моделируется. 1% Low и загрузка компонентов из базового результата не переносятся.');
  for(const [name,value] of [['RT',row.ray_tracing_mode],['апскейлинга',row.upscaling_mode],['генерации кадров',row.frame_generation_mode]]){
    if(value===null)limitations.push(`Состояние ${name} не указано источником и не считается выключенным.`);
  }
  if(!query.gameVersion)limitations.push(`Версия игры в источнике: ${row.game_version??'не указана'}; установленная версия не определяется.`);
  const conditions={
    game:row.game_name,gpu:gpuAssessment?.model??row.gpu_model,formFactor:gpuAssessment?.formFactor??row.form_factor,cpu:row.cpu_model,cpuId:row.cpu_id,ramGb:row.ram_gb,
    resolution:projection?projection.to.resolution:fromResolution,graphicsPreset:query.graphicsPreset,
    rayTracingMode:row.ray_tracing_mode,upscalingMode:row.upscaling_mode,frameGenerationMode:row.frame_generation_mode,
    gameVersion:row.game_version,measuredAt:row.measured_at,sampleCount:row.sample_count,os:row.os,driver:row.driver,
    details:JSON.parse(row.conditions_json)
  };
  const averageFps=projection?.averageFps??(measured?row.average_fps:Math.min(roundedEstimate(row.average_fps),row.game_fps_cap>0&&row.average_fps<=row.game_fps_cap?row.game_fps_cap:Infinity));
  return {status:200,body:{
    benchmarkId:row.id,resultType:measured?'measured':'estimated',dataType:measured?'measured':'estimated',
    method:gpuAssessment?'gpu-index-estimate':measured?'measured':projection?'heuristic':'dataset-estimate',
    label:measured?'Реальный бенчмарк':'Ориентировочный прогноз',confidence,explanation,
    sourceName:projection?`FrameScope на основе ${row.source_name}`:row.source_name,sourceUrl:row.source_url,
    averageFps,onePercentLow:projection?null:row.one_percent_low,gpuUsage:projection?null:row.gpu_usage,cpuUsage:projection?null:row.cpu_usage,
    cpuConsidered:row.data_type==='measured',ramConsidered:row.data_type==='measured',limitations,
    source:{name:row.source_name,url:row.source_url,datasetUrl:row.dataset_url,license:row.license,datasetVersion:row.dataset_version},
    ...(gpuAssessment ? {gpuAssessment} : {}),
    conditions,basis:{benchmarkId:row.id,dataType:row.data_type,averageFps:row.average_fps,resolution:fromResolution,graphicsPreset:row.graphics_preset,gameVersion:row.game_version,measuredAt:row.measured_at},
    adjustments:projection?{version:projection.version,factors:projection.factors,limits:projection.limits}:null,
    matchedRecords,timeSeries:null
  }};
}

function estimateFps(db, body, query, entities) {
  if(query.cpuId===null||query.gpuId===null)return {status:404,body:{code:'MANUAL_HARDWARE_NO_DATA',message:'Для этой модели недостаточно данных даже для ориентировочного прогноза. Выбери точную модель из подсказок, если она есть.',manualHardware:{cpuName:query.cpuName??null,gpuName:query.gpuName??null},alternatives:[],alternativesTotal:0}};
  if(query.missingSettings.length)return {status:404,body:{code:'SETTINGS_REQUIRED',message:'Не заданы обязательные графические настройки.',missingSettings:query.missingSettings,alternatives:[],alternativesTotal:0}};
  resolveGraphicsRequest(db,body,query);
  if (query.graphicsPreset === legacyPilot.preset) return estimateLegacyPilot(db, query, entities);
  const exact=findCandidates(db,query).filter(row=>compatible(row,query));
  if (exact[0]?.data_type !== 'measured') {
    const memoryForecast = estimateByRamProfile(query, entities);
    if (memoryForecast) return memoryForecast;
  }
  const historical = entities.game.identity_key === legacyGameKey && query.graphicsPreset === legacyPilot.approximatePreset
    ? estimateLegacyPilot(db, query, entities)
    : null;
  // Точный замер запрошенного пресета в приоритете. Затем предпочитаем расчёт по игровым тестам.
  if (exact[0]?.data_type !== 'measured' && historical?.status === 200 &&
      historical.body.pilot.index?.field !== hardwareIndexes.gpu.field) return historical;
  if(exact.length)return applyCpuForecast(db,query,responseFor(exact[0],query,{matchedRecords:exact.length}));
  // Сначала пробуем пересчёт с той же GPU и теми же режимами.
  const nearby=findNearbyCandidates(db,query).filter(row=>compatible(row,query)).map(row=>({row,projection:projectFps(row,query)})).filter(item=>item.projection);
  // Ближайшие условия важнее типа основы. При равной дистанции SQL уже ставит замер первым.
  nearby.sort((a,b)=>a.projection.distance-b.projection.distance);
  if(nearby.length)return applyCpuForecast(db,query,responseFor(nearby[0].row,query,{projection:nearby[0].projection,matchedRecords:nearby.length}));
  if (historical?.status === 200) return historical;
  const indexed = estimateByGpuIndex(db, query, entities.gpu);
  if (indexed?.projection) return applyCpuForecast(db, query, responseFor(indexed.row, query, {
    projection: indexed.projection, matchedRecords: indexed.assessment.references.length, gpuAssessment: indexed.assessment
  }));
  const messages = {
    'missing-game-estimates': 'Недостаточно данных для прогноза. В базе нет опорных оценок FPS для этой игры. Они загружаются командой npm.cmd run import.',
    'missing-gpu-score': 'Недостаточно данных для прогноза. Для выбранной видеокарты нет индекса производительности и подходящего игрового замера.'
  };
  const message = messages[indexed?.unavailable] ?? 'Недостаточно данных даже для ориентировочного прогноза. Для выбранных игры, GPU или графических режимов нет подходящей основы.';
  const alternatives=availability(db,{gameId:query.gameId,gpuId:query.gpuId,limit:12});
  return {status:404,body:{code:'INSUFFICIENT_DATA',message,alternatives:alternatives.items,alternativesTotal:alternatives.total,assumptions:[]}};
}

export function estimate(db, body) {
  const query = validateEstimate(body);
  const entities = {};
  for (const [kind, table] of [['game', 'games'], ['gpu', 'graphics_cards'], ['cpu', 'processors']]) {
    const field = kind + 'Id';
    const id = query[field];
    if (id === null) continue;
    const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
    if (!row) throw new ApiError(400, 'UNKNOWN_ENTITY', `Неизвестный ${field}.`);
    entities[kind] = row;
  }
  const result = estimateFps(db, body, query, entities);
  if (result.status === 200 && query.ramProfile && !result.body.memoryAssessment) {
    result.body.memoryAssessment = {
      profile: query.ramProfile.id,
      status: result.body.resultType === 'measured' ? 'published-measurement' : 'unavailable'
    };
  }
  const requirements = assessRequirements(db, entities.game.identity_key, { ...query, ...entities });
  if (requirements) result.body.requirements = requirements;
  return result;
}
