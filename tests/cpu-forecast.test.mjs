import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { seedDatabase } from '../src/db/seed.js';
import { insertBenchmark } from '../src/services/importers.js';
import { estimate } from '../src/services/estimate.js';
import { assessCpu } from '../src/services/cpu-forecast.js';

// Изолированные вымышленные значения для проверки алгоритма, не данные рабочей базы.
function fixture(t) {
  const db=openDatabase(':memory:');t.after(()=>db.close());seedDatabase(db);
  db.exec('DELETE FROM cpu_game_tests; DELETE FROM cpu_gaming_scores; DELETE FROM cpu_reference_sources;');
  const gpuId=db.prepare('SELECT id FROM graphics_cards WHERE model=?').get('NVIDIA GeForce RTX 4070').id;
  const query={gameId:1,cpuId:4,gpuId,ramGb:32,resolution:'1920x1080',graphicsPreset:'high',rayTracingMode:'off',upscalingMode:'off',frameGenerationMode:'off'};
  function source(id='cpu-test') {
    db.prepare('INSERT OR IGNORE INTO cpu_reference_sources(id,name,url,checked_at,rights,reference_gpu,scope) VALUES (?,?,?,?,?,?,?)')
      .run(id,'CPU TEST ONLY','https://example.com/cpu-test','2026-01-01','TEST ONLY','TEST GPU','TEST CONDITIONS');
  }
  function cpu(cpuId,fps,{sourceId='cpu-test',scope='cpu-oriented-test',gameId=1}={}) {
    source(sourceId);
    db.prepare('INSERT INTO cpu_game_tests(game_id,cpu_id,source_id,average_fps,settings,scope) VALUES (?,?,?,?,?,?)')
      .run(gameId,cpuId,sourceId,fps,'TEST low preset',scope);
  }
  function score(cpuId,value,sourceId='cpu-test') {
    source(sourceId);db.prepare('INSERT INTO cpu_gaming_scores(cpu_id,source_id,score) VALUES (?,?,?)').run(cpuId,sourceId,value);
  }
  function gpu(type='estimated',overrides={}) {
    db.prepare('INSERT OR IGNORE INTO benchmark_sources(name,url,license,dataset_version,data_type) VALUES (?,?,?,?,?)')
      .run('GPU TEST '+type,'https://example.com/gpu-test','TEST ONLY','fixture',type);
    const sourceId=db.prepare('SELECT id FROM benchmark_sources WHERE name=?').get('GPU TEST '+type).id;
    return insertBenchmark(db,{game_id:1,gpu_id:gpuId,cpu_id:type==='measured'?query.cpuId:null,ram_gb:type==='measured'?32:null,
      resolution_width:1920,resolution_height:1080,graphics_preset:'high',ray_tracing_mode:'off',upscaling_mode:'off',frame_generation_mode:'off',
      average_fps:300,source_id:sourceId,data_type:type,external_key:'fixture',source_url:'https://example.com/gpu-test',os:type==='measured'?'windows':null,...overrides});
  }
  return {db,query,cpu,score,gpu};
}

test('точный замер конфигурации выше CPU-теста и модели; реальные метрики сохраняются',t=>{
  const {db,query,cpu,gpu}=fixture(t);gpu();cpu(query.cpuId,40);gpu('measured',{average_fps:120,one_percent_low:90,gpu_usage:95});
  const body=estimate(db,query).body;
  assert.equal(body.resultType,'measured');assert.equal(body.averageFps,120);assert.equal(body.onePercentLow,90);assert.equal(body.gpuUsage,95);
  assert.equal(body.cpuAssessment.method,'matched-system');assert.equal(body.cpuAssessment.source,undefined);assert.equal(body.ramConsidered,true);
});

test('прямой CPU-тест этой игры приоритетнее оценки по игровому индексу',t=>{
  const {db,query,cpu,score,gpu}=fixture(t);gpu();cpu(query.cpuId,200);cpu(3,180);score(query.cpuId,50);score(3,100);
  const body=estimate(db,query).body;
  assert.equal(body.method,'cpu-aware');assert.equal(body.resultType,'estimated');assert.equal(body.confidence,'low');
  assert.equal(body.cpuAssessment.method,'game-test');assert.equal(body.averageFps,200);assert.equal(body.cpuConsidered,true);assert.equal(body.ramConsidered,false);
  assert.match(body.explanation,/Для выбранного CPU есть тест/);assert.equal(body.cpuAssessment.reference.cpuId,query.cpuId);
  for(const key of ['onePercentLow','gpuUsage','cpuUsage'])assert.equal(body[key],null);
});

test('при отсутствии прямого теста используется индекс только той же игровой серии',t=>{
  const {db,query,cpu,score,gpu}=fixture(t);gpu();cpu(3,200);score(3,100);score(query.cpuId,50);
  cpu(2,500,{sourceId:'other-series'});score(2,100,'other-series');
  const body=estimate(db,query).body;
  assert.equal(body.cpuAssessment.method,'gaming-index-estimate');assert.equal(body.cpuAssessment.factor,.5);
  assert.equal(body.averageFps,100);assert.equal(body.cpuAssessment.source.id,'cpu-test');assert.match(body.explanation,/отношение игровых индексов/);
  assert.equal(body.gpuMethod,'dataset-estimate');assert.equal(body.cpuAssessment.gpuEstimateFps,300);
});

test('слабая GPU-основа не ускоряется при замене CPU и не получает двойной штраф',t=>{
  const {db,query,cpu,gpu}=fixture(t);gpu('estimated',{average_fps:60});cpu(query.cpuId,180);cpu(3,300);
  for(const cpuId of [query.cpuId,3]){
    const body=estimate(db,{...query,cpuId}).body;assert.equal(body.averageFps,60);assert.equal(body.cpuAssessment.applied,false);assert.equal(body.cpuConsidered,true);
  }
});

test('без CPU-основы сохраняется GPU-прогноз и явный статус; аналог CPU не подставляется',t=>{
  const {db,query,cpu,score,gpu}=fixture(t);gpu();cpu(3,200);score(3,100);
  const body=estimate(db,query).body;
  assert.equal(body.averageFps,300);assert.equal(body.cpuAssessment.method,'not-estimated');assert.equal(body.cpuConsidered,false);
  assert.ok(body.limitations.some(note=>note.includes('Влияние CPU не оценено')));
});

test('CPU-тест сам по себе не становится FPS другой видеокарты или игры',t=>{
  const {db,query,cpu}=fixture(t);cpu(query.cpuId,200);
  const response=estimate(db,query);assert.equal(response.status,404);assert.equal(response.body.averageFps,undefined);
});

test('неизвестные/включённые режимы, другая ОС и фильтр патча не получают CPU-коэффициентов',t=>{
  const {db,query,cpu}=fixture(t);cpu(query.cpuId,200);
  const resolved={...query,width:1920,height:1080};
  for(const change of [{rayTracingMode:'ultra'},{upscalingMode:'dlss quality'},{frameGenerationMode:'on'},{rayTracingMode:null},{os:'linux'},{gameVersion:'2.31'}]){
    assert.equal(assessCpu(db,{...resolved,...change}).considered,false);
  }
});

test('старое издание и лимит движка не принимаются за предел CPU',t=>{
  const {db,query,cpu,gpu}=fixture(t);gpu();cpu(query.cpuId,40,{scope:'legacy-version-proxy'});cpu(3,60,{scope:'engine-limited-test'});
  const body=estimate(db,query).body;assert.equal(body.averageFps,300);assert.equal(body.cpuAssessment.considered,false);
});

test('проектирование измеренного результата не запускает повторную CPU-модель',t=>{
  const {db,query,cpu,gpu}=fixture(t);gpu('measured',{average_fps:100});cpu(query.cpuId,20);
  const body=estimate(db,{...query,resolution:'2560x1440'}).body;
  assert.equal(body.averageFps,70);assert.equal(body.method,'heuristic');assert.equal(body.cpuAssessment.method,'matched-system');assert.equal(body.ramConsidered,true);
});

test('реальный справочный снимок применяется без дублей и хранится отдельно от бенчмарков',t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());seedDatabase(db);
  const counts=()=>db.prepare('SELECT (SELECT count(*) FROM cpu_game_tests) tests,(SELECT count(*) FROM cpu_gaming_scores) scores,(SELECT count(*) FROM benchmarks) benchmarks').get();
  const before=counts();assert.equal(before.tests,33); // В seed-каталоге есть Cyberpunk, Witcher 3 и GTA V.
  assert.equal(before.scores,16);assert.equal(before.benchmarks,0);seedDatabase(db);assert.deepEqual(counts(),before);
});
