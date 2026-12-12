import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openDatabase } from '../src/db/database.js';
import { seedDatabase,ensureHardware } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { insertBenchmark } from '../src/services/importers.js';

async function fixture(t){
  const db=openDatabase(':memory:');seedDatabase(db);
  const server=createApp(db).listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));db.close();});
  const base='http://127.0.0.1:'+server.address().port;
  const request=async(path,body)=>{const response=await fetch(base+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:response.status,body:await response.json()};};
  const gpuId=db.prepare('SELECT id FROM graphics_cards WHERE model=?').get('NVIDIA GeForce RTX 4070').id;
  const body={gameId:1,cpuId:1,gpuId,ramGb:32,resolution:'1920x1080',graphicsPreset:'high',rayTracingMode:'off',upscalingTechnology:'off',upscalingQuality:null,frameGenerationMode:'off'};
  return {db,request,body};
}

test('поиск GPU показывает подборку и карты с замерами, различает SUPER и Mobile',async t=>{
  const {db,request}=await fixture(t);
  const superId=ensureHardware(db,'gpu','GeForce RTX 4070 SUPER','Desktop');
  const outside=ensureHardware(db,'gpu','GeForce RTX test outside catalog','Desktop');
  const found=await request('/api/hardware/gpus?search=RTX%204070%20SUPER&limit=10');
  assert.ok(found.body.items.some(row=>row.id===superId));
  assert.ok(found.body.items.some(row=>/Ti Super/i.test(row.model)&&row.id!==superId));
  const all=await request('/api/hardware/gpus');
  assert.equal(all.body.items.length,108);
  assert.ok(all.body.items.some(row=>row.model==='GeForce RTX 3060 Laptop GPU'&&row.form_factor==='Mobile'));
  assert.ok(!all.body.items.some(row=>row.id===outside));
  const source=db.prepare("INSERT INTO benchmark_sources(name,url,license,dataset_version,data_type) VALUES ('TEST','https://example.com','TEST','1','measured')").run().lastInsertRowid;
  insertBenchmark(db,{game_id:1,gpu_id:outside,resolution_width:1920,resolution_height:1080,graphics_preset:'high',
    average_fps:60,source_id:source,data_type:'measured',external_key:'test-gpu',source_url:'https://example.com'});
  const measured=await request('/api/hardware/gpus?search=outside');
  assert.equal(measured.body.items[0].id,outside);
  assert.equal((await request('/api/hardware/gpus?search='+encodeURIComponent("' OR 1=1 --"))).body.items.length,0);
  assert.equal((await request('/api/hardware/gpus?limit=0')).status,400);
  assert.equal((await request('/api/hardware/cpus?search[]=Ryzen')).status,400);
  const ryzen5=(await request('/api/hardware/cpus?search=RYZEN%205')).body.items;
  assert.ok(ryzen5.some(item=>item.model==='AMD Ryzen 5 7600'));
  assert.ok(ryzen5.some(item=>item.model==='AMD Ryzen 5 7600X'));
  assert.notEqual(ryzen5.find(item=>item.model==='AMD Ryzen 5 7600').id,ryzen5.find(item=>item.model==='AMD Ryzen 5 7600X').id);
});

test('ручной CPU/GPU не подбирается по похожему имени и не записывается в справочник',async t=>{
  const {db,request,body}=await fixture(t);
  const counts=()=>['processors','graphics_cards','benchmarks'].map(table=>db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n);
  const before=counts();
  for(const [kind,name]of [['gpu','GeForce RTX 4070 SUPER UNKNOWN'],['cpu','Мой неизвестный процессор'],['gpu','NVIDIA GeForce RTX 4070']]){
    const payload={...body};delete payload[kind+'Id'];payload[kind+'Name']=name;
    const result=await request('/api/benchmarks/estimate',payload);
    assert.equal(result.status,404);assert.equal(result.body.code,'MANUAL_HARDWARE_NO_DATA');assert.equal(result.body.manualHardware[kind+'Name'],name);assert.equal(result.body.averageFps,undefined);
  }
  assert.deepEqual(counts(),before);
});

test('поправка RAM использует парные тесты игры и сохраняет обычный прогноз вне их условий', async t => {
  const { db, request, body } = await fixture(t);
  const path = '/api/benchmarks/estimate';
  const cpuId = ensureHardware(db, 'cpu', 'AMD Ryzen 9 9900X');
  const gpuId = ensureHardware(db, 'gpu', 'NVIDIA GeForce RTX 5090', 'Desktop');
  const hogwarts = db.prepare('SELECT id FROM games WHERE steam_appid=?').get('990080').id;
  const counterStrike = db.prepare('SELECT id FROM games WHERE steam_appid=?').get('730').id;
  const query = { ...body, gameId: hogwarts, cpuId, gpuId, graphicsPreset: 'ultra' };

  const settings = await request(`/api/games/${hogwarts}/settings?gpuId=${gpuId}`);
  assert.ok(settings.body.presets.some(item => item.value === 'ultra'));
  const requestProfile = async (ramProfile, overrides = {}) => {
    const result = await request(path, { ...query, ...overrides, ramProfile });
    assert.equal(result.status, 200);
    return result.body;
  };
  const slow = await requestProfile('ddr5-4800');
  const middle = await requestProfile('ddr5-5600');
  const fast = await requestProfile('ddr5-6000');
  assert.equal(slow.method, 'ram-reference-estimate');
  assert.equal(slow.resultType, 'estimated');
  assert.equal(slow.source.name, 'PC Gamer');
  assert.equal(slow.onePercentLow, null);
  assert.equal(slow.memoryAssessment.factor, 154 / 183);
  assert.equal(fast.memoryAssessment.factor, 1);
  assert.deepEqual([slow.averageFps, middle.averageFps, fast.averageFps], [155, 175, 185]);

  const cs2 = await requestProfile('ddr5-4800', { gameId: counterStrike });
  assert.equal(cs2.memoryAssessment.factor, 363 / 392);
  const hogwarts4k = await requestProfile('ddr5-4800', { resolution: '3840x2160' });
  assert.equal(hogwarts4k.memoryAssessment.factor, 1);
  assert.equal(hogwarts4k.memoryAssessment.comparisonFps, 131);

  const insertSource = (name, dataType) => Number(db.prepare(
    'INSERT INTO benchmark_sources(name,url,license,dataset_version,data_type) VALUES (?,?,?,?,?)'
  ).run(name, 'https://example.com', 'TEST', 'fixture-ram', dataType).lastInsertRowid);
  const row = {
    game_id: hogwarts, gpu_id: gpuId, resolution_width: 1920, resolution_height: 1080,
    graphics_preset: 'ultra', ray_tracing_mode: 'off', upscaling_mode: 'off', frame_generation_mode: 'off',
    average_fps: 200, source_url: 'https://example.com'
  };
  insertBenchmark(db, { ...row, source_id: insertSource('RAM estimate fixture', 'estimated'), data_type: 'estimated', external_key: 'ram-estimate' });
  const baseline = await requestProfile(undefined);
  assert.equal(baseline.averageFps, 200);
  assert.equal(baseline.memoryAssessment, undefined);
  for (const profile of ['ddr4-3200', 'ddr5-6400']) {
    const fallback = await requestProfile(profile);
    assert.equal(fallback.averageFps, baseline.averageFps);
    assert.deepEqual(fallback.memoryAssessment, { profile, status: 'unavailable' });
  }
  assert.equal((await requestProfile('ddr5-4800', { ramGb: 16 })).averageFps, baseline.averageFps);
  assert.equal((await request(path, { ...query, ramProfile: '3200' })).status, 400);

  insertBenchmark(db, {
    ...row, cpu_id: cpuId, ram_gb: 32, os: 'windows', average_fps: 199,
    source_id: insertSource('RAM measured fixture', 'measured'), data_type: 'measured', external_key: 'ram-measured'
  });
  const measured = await requestProfile('ddr5-4800');
  assert.equal(measured.resultType, 'measured');
  assert.equal(measured.averageFps, 199);
  assert.equal(measured.memoryAssessment.status, 'published-measurement');
});

test('неверные ручные модели отклоняются, текст с HTML не исполняется',async t=>{
  const {db,request,body}=await fixture(t);
  for(const name of ['', ' ', 'x'.repeat(121),['GPU'],'bad\nGPU']){
    const payload={...body,gpuName:name};delete payload.gpuId;
    assert.equal((await request('/api/benchmarks/estimate',payload)).status,400);
  }
  assert.equal((await request('/api/benchmarks/estimate',{...body,gpuName:'RTX'})).status,400);
  const payload={...body,gpuName:'<img src=x onerror=alert(1)>'};delete payload.gpuId;
  assert.equal((await request('/api/benchmarks/estimate',payload)).status,404);
  assert.ok(db.prepare('SELECT count(*) n FROM graphics_cards').get().n>0);
});

test('настройки игры зависят от GPU; непроверенные технологии не предлагаются',async t=>{
  const {db,request,body}=await fixture(t);
  const caps=(game,gpu)=>request(`/api/games/${game}/settings`+(gpu?'?gpuId='+gpu:''));
  const cyber=(await caps(1,body.gpuId)).body;
  assert.ok(cyber.upscaling.some(item=>item.value==='dlss'&&item.modes.includes('quality')));
  assert.ok(cyber.frameGeneration.some(item=>item.value==='dlss-fg'));
  assert.deepEqual(cyber.rayTracing.map(item=>item.value),['off','low','medium','ultra','overdrive']);
  const control=(await caps(2,body.gpuId)).body;
  assert.ok(!control.upscaling.some(item=>item.value.startsWith('fsr')));
  assert.equal(control.frameGeneration.length,1);assert.ok(!control.rayTracing.some(item=>item.value==='low'));
  const radeon=ensureHardware(db,'gpu','AMD Radeon RX 6600','Desktop');
  const amd=(await caps(1,radeon)).body;
  assert.ok(!amd.upscaling.some(item=>item.value==='dlss'));assert.ok(amd.upscaling.some(item=>item.value==='fsr-2.1'));
  assert.ok(!amd.upscaling.some(item=>item.value==='fsr-3.1'));assert.ok(amd.frameGeneration.some(item=>item.value==='fsr-3.1-fg'));
  const rtx3060=ensureHardware(db,'gpu','NVIDIA GeForce RTX 3060','Desktop');
  assert.ok(!(await caps(1,rtx3060)).body.frameGeneration.some(item=>item.value==='dlss-fg'));
  assert.deepEqual((await caps(9,body.gpuId)).body.upscaling.map(item=>item.value),['off']);
  assert.deepEqual((await caps(1)).body.upscaling.map(item=>item.value),['off']);
  assert.equal((await caps('unknown',body.gpuId)).status,404);
  assert.equal((await caps(1,99999)).status,400);
});

test('разделённые технология/качество точно сопоставляются, без интерполяции и смешивания API',async t=>{
  const {db,request,body}=await fixture(t);
  // Только тестовые числа в in-memory БД, не в рабочем датасете.
  const source=Number(db.prepare('INSERT INTO benchmark_sources(name,url,license,dataset_version,data_type) VALUES (?,?,?,?,?)').run('TEST ONLY','https://example.com','TEST','fixture','estimated').lastInsertRowid);
  insertBenchmark(db,{game_id:1,gpu_id:body.gpuId,resolution_width:1920,resolution_height:1080,graphics_preset:'high',ray_tracing_mode:'off',upscaling_mode:'dlss quality',frame_generation_mode:'off',average_fps:100,source_id:source,data_type:'estimated',external_key:'test-dlss',source_url:'https://example.com'});
  const query={...body,upscalingTechnology:'dlss',upscalingQuality:'quality'};
  assert.equal((await request('/api/benchmarks/estimate',query)).body.averageFps,100);
  assert.equal((await request('/api/benchmarks/estimate',{...query,upscalingQuality:'balanced'})).status,404);
  assert.equal((await request('/api/benchmarks/estimate',{...query,upscalingMode:'off'})).status,400);
  assert.equal((await request('/api/benchmarks/estimate',{...body,upscalingQuality:'quality'})).status,400);
  assert.equal((await request('/api/benchmarks/estimate',{...query,gameId:9})).status,400);
  assert.equal((await request('/api/benchmarks/estimate',{...body,frameGenerationMode:'dlss-fg'})).status,400);
  const missing={...body};delete missing.rayTracingMode;
  assert.equal((await request('/api/benchmarks/estimate',missing)).body.code,'SETTINGS_REQUIRED');
  assert.equal(db.prepare('SELECT count(*) n FROM benchmarks').get().n,1);
});
