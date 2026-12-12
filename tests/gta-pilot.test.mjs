import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { ensureHardware, seedDatabase } from '../src/db/seed.js';
import { getCatalog, getHardware } from '../src/repositories/catalog.js';
import { estimate } from '../src/services/estimate.js';
import { graphicsSettings } from '../src/services/graphics-settings.js';
import { importLegacyPilot } from '../src/services/import-gta.js';
import { insertBenchmark, sourceId } from '../src/services/importers.js';

// Числа и HTML для теста парсера. Реальный источник загружается командой pilot:gta.
function fixture(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  seedDatabase(db);
  const gameId = getCatalog(db, { search: 'GTA 5 Legacy' }).items[0].id;
  const cpuId = name => db.prepare('SELECT id FROM processors WHERE model=?').get(name).id;
  const gpuId = name => ensureHardware(db, 'gpu', name, 'Desktop');
  const runs = [
    ['GeForce GTX 980 4096 Мбайт (1126/7012)', 80, 90],
    ['GeForce GTX 760 2048 Мбайт (980/6008)', 60, 70],
    ['GeForce GTX 750 Ti 2048 Мбайт (1020/5400)', 30, 40]
  ];
  const cpuRuns = [['Core i7-4790K @ 4000 МГц', 78, 89], ['Core i5-4590 @ 3300 МГц', 50, 60]];
  const chart = records => '[' + records.map(([label, low, avg]) => `['${label}',1,2,3,${low},${avg}]`).join(',') + ']';
  const tables = Array.from({ length: 8 }, () => "[['Unused chart',1,2,3,200,300]]");
  tables[2] = chart(runs);
  tables[4] = chart(runs.map(([label, min, avg]) => [label, min / 2, avg / 2]));
  tables[6] = chart(cpuRuns);
  const html = `var data=[${tables.join(',')}]; var groups=[[2,3,4,5],[6,7]]; chartdraw(2, 400); chartdraw(4, 400); chartdraw(6, 400);`;
  const importRows = () => importLegacyPilot(db, { gpuHtml: html, cpuHtml: html });
  const payload = {
    gameId, cpuId: cpuId('Intel Core i7-4790K'), ramGb: 8, resolution: '1920x1080', graphicsPreset: 'legacy-2015',
    rayTracingMode: 'off', upscalingTechnology: 'off', frameGenerationMode: 'off'
  };
  return { db, gameId, cpuId, gpuId, importRows, payload };
}

test('поиск GTA V Legacy и ноутбучного CPU работает на начальном справочнике', t => {
  const { db, gameId } = fixture(t);
  assert.equal(getCatalog(db, { search: 'GTA V Legacy' }).items[0].id, gameId);
  const cpu = getHardware(db, 'cpus', { search: 'Core i9 13980HX' }).find(item => item.model === 'Intel Core i9-13980HX');
  assert.equal(cpu?.form_factor, 'Mobile');
  assert.ok(getHardware(db, 'cpus', {}).length > 480);
});

test('локальный импорт берёт штатные серии и сохраняет FPS и условия без дублей', t => {
  const { db, gameId, gpuId, importRows, payload } = fixture(t);
  assert.ok(!graphicsSettings(db, gameId).presets.some(item => item.value === 'legacy-2015'));
  assert.equal(importRows().inserted, 8);
  assert.equal(importRows().duplicates, 8);
  assert.ok(graphicsSettings(db, gameId).presets.some(item => item.value === 'legacy-2015'));
  const request = { ...payload, gpuId: gpuId('GeForce GTX 980') };
  const result = estimate(db, request);
  assert.equal(result.status, 200);
  assert.equal(result.body.method, 'historical-benchmark');
  assert.equal(result.body.confidence, 'high');
  assert.equal(result.body.averageFps, 90);
  assert.equal(result.body.onePercentLow, null);
  assert.equal(result.body.conditions.details.minimumFps, 80);
  assert.equal(result.body.pilot.runs.length, 2);
  assert.equal(estimate(db, { ...request, resolution: '2560x1440' }).body.averageFps, 45);
  const moreRam = estimate(db, { ...request, ramGb: 16 }).body;
  assert.equal(moreRam.resultType, 'estimated');
  assert.equal(moreRam.averageFps, 90);
  assert.equal(moreRam.ramConsidered, false);
  for (const change of [{ ramGb: 4 }, { os: 'linux' }, { resolution: '7680x4320' }, { gameVersion: 'Enhanced' }]) {
    const unavailable = estimate(db, { ...request, ...change });
    assert.equal(unavailable.status, 404);
    assert.equal(unavailable.body.averageFps, undefined);
    assert.ok(unavailable.body.requirements);
  }
});

test('соседние замеры выбираются по индексу в пределах одной серии', t => {
  const { db, gpuId, cpuId, importRows, payload } = fixture(t);
  importRows();
  const index = db.prepare('UPDATE graphics_cards SET g3d_mark=? WHERE id=?');
  index.run(4000, gpuId('GeForce GTX 750 Ti'));
  index.run(5000, gpuId('GeForce GTX 760'));
  index.run(4500, gpuId('GeForce GTX 660'));
  const gpuResult = estimate(db, { ...payload, gpuId: gpuId('GeForce GTX 660') }).body;
  assert.equal(gpuResult.averageFps, 55);
  assert.equal(gpuResult.pilot.component, 'gpu');
  assert.deepEqual(gpuResult.pilot.runs.map(run => run.averageFps), [40, 70]);
  const high = estimate(db, { ...payload, gpuId: gpuId('GeForce GTX 660'), graphicsPreset: 'high' });
  assert.equal(high.status, 200);
  assert.equal(high.body.averageFps, gpuResult.averageFps);
  assert.equal(high.body.pilot.component, 'gpu');
  assert.equal(high.body.confidence, 'low');
  const cpuResult = estimate(db, { ...payload, cpuId: cpuId('Intel Core i7-3770'), gpuId: gpuId('GeForce GTX 980') }).body;
  assert.equal(cpuResult.averageFps, 70);
  assert.equal(cpuResult.pilot.component, 'cpu');
  const combined = { ...payload, cpuId: cpuId('Intel Core i5-4590'), gpuId: gpuId('GeForce GTX 760') };
  assert.equal(estimate(db, combined).body.averageFps, 60);
  assert.equal(estimate(db, combined).body.pilot.mode, 'combined');
  assert.equal(estimate(db, { ...combined, resolution: '2560x1440' }).status, 404);
  assert.equal(estimate(db, { ...combined, resolution: '3840x2160' }).status, 404);
  assert.equal(estimate(db, { ...combined, cpuId: cpuId('Intel Core i9-13980HX') }).status, 404);
  index.run(3500, gpuId('GeForce GTX 660'));
  assert.equal(estimate(db, { ...payload, gpuId: gpuId('GeForce GTX 660') }).status, 404);
});

test('прогноз Legacy в 4K использует сопоставимый результат в QHD', t => {
  const { db, gpuId, importRows, payload } = fixture(t);
  importRows();
  for (const graphicsPreset of ['high', 'legacy-2015']) {
    const request = { ...payload, gpuId: gpuId('GeForce GTX 980'), graphicsPreset, resolution: '3840x2160' };
    const { status, body } = estimate(db, request);
    assert.equal(status, 200);
    assert.equal(body.resultType, 'estimated');
    assert.equal(body.method, 'historical-estimate');
    assert.equal(body.confidence, 'low');
    assert.equal(body.averageFps, 25);
    assert.equal(body.onePercentLow, null);
    assert.equal(body.conditions.resolution, '3840x2160');
    assert.equal(body.basis.resolution, '2560x1440');
    assert.equal(body.basis.averageFps, 45);
    assert.equal(body.adjustments.factors.resolution, 0.4 / 0.72);
    assert.match(body.explanation, /4K.*QHD.*45 FPS.*0,56/);
    assert.ok(body.requirements);
    assert.equal(estimate(db, { ...request, ramGb: 4 }).status, 404);
  }
});

test('для качества Высокое замер Legacy используется автоматически как ориентир', t => {
  const { db, importRows, payload } = fixture(t);
  const gpuId = ensureHardware(db, 'gpu', 'GeForce GTX 980', 'Desktop');
  const request = { ...payload, gpuId, graphicsPreset: 'high' };
  assert.equal(estimate(db, request).status, 404);
  importRows();
  const { status, body } = estimate(db, request);
  assert.equal(status, 200);
  assert.equal(body.resultType, 'estimated');
  assert.equal(body.method, 'historical-estimate');
  assert.equal(body.confidence, 'medium');
  assert.equal(body.averageFps, 90);
  assert.equal(body.onePercentLow, null);
  assert.equal(body.conditions.graphicsPreset, 'high');
  assert.equal(body.basis.graphicsPreset, 'legacy-2015');
  assert.match(body.explanation, /разрешение совпадают с тестом.*«Высокого».*ориентиром.*2015/);
  assert.ok(body.requirements);
  assert.equal(estimate(db, { ...request, resolution: '2560x1440' }).body.averageFps, 45);
  assert.equal(estimate(db, { ...request, ramGb: 16 }).body.confidence, 'low');
  for (const change of [
    { graphicsPreset: 'ultra' }, { resolution: '7680x4320' }, { ramGb: 4 }, { os: 'linux' },
    { gameVersion: 'Other patch' }, { rayTracingMode: null }
  ]) {
    // Явно неизвестные режимы доступны в старом формате запроса.
    const { upscalingTechnology, ...legacyRequest } = request;
    const unavailable = estimate(db, { ...legacyRequest, upscalingMode: 'off', ...change });
    assert.equal(unavailable.status, 404);
    assert.equal(unavailable.body.averageFps, undefined);
  }
  const source = sourceId(db, 'Тестовый источник', 'https://example.com', 'Тест', 'v1', 'estimated');
  insertBenchmark(db, {
    game_id: request.gameId, gpu_id: request.gpuId, resolution_width: 1920, resolution_height: 1080,
    graphics_preset: 'high', ray_tracing_mode: 'off', upscaling_mode: 'off', frame_generation_mode: 'off',
    average_fps: 75, source_id: source, data_type: 'estimated', external_key: 'high', source_url: 'https://example.com'
  });
  const preferred = estimate(db, request).body;
  assert.equal(preferred.method, 'historical-estimate');
  assert.equal(preferred.averageFps, 90);
  const measuredSource = sourceId(db, 'Измерение', 'https://example.com', 'Тест', 'v1', 'measured');
  insertBenchmark(db, {
    game_id: request.gameId, gpu_id: request.gpuId, cpu_id: request.cpuId, ram_gb: 8, os: 'windows',
    resolution_width: 1920, resolution_height: 1080, graphics_preset: 'high',
    ray_tracing_mode: 'off', upscaling_mode: 'off', frame_generation_mode: 'off',
    average_fps: 72, source_id: measuredSource, data_type: 'measured', external_key: 'measured-high', source_url: 'https://example.com'
  });
  assert.equal(estimate(db, request).body.method, 'measured');
});

test('GTA V рассчитывает FPS по замерам и индексу InnoReviews без импортированного G3D Mark', t => {
  const { db, importRows, payload } = fixture(t);
  importRows();
  const gpuId = ensureHardware(db, 'gpu', 'GeForce GTX 1650', 'Desktop');
  const { status, body } = estimate(db, { ...payload, gpuId, graphicsPreset: 'high' });
  assert.equal(status, 200);
  assert.equal(body.resultType, 'estimated');
  assert.equal(body.method, 'historical-estimate');
  assert.equal(body.sourceName, 'Overclockers.ru');
  assert.equal(body.pilot.index.name, 'Индекс растеризации InnoReviews');
  assert.equal(body.pilot.runs.length, 2);
  assert.equal(body.averageFps, 73);
});

test('требования разных изданий доступны при отсутствии FPS и сравнивают только известное', t => {
  const { db, cpuId, gpuId, importRows, payload } = fixture(t);
  importRows();
  const enhancedId = Number(db.prepare("INSERT INTO games(name,slug,identity_key) VALUES ('Grand Theft Auto V Enhanced','enhanced','steam:3240220')").run().lastInsertRowid);
  const request = { ...payload, cpuId: cpuId('Intel Core 2 Quad Q6600'), gpuId: gpuId('GeForce 9800 GT'), ramGb: 4 };
  const legacy = estimate(db, request);
  assert.equal(legacy.status, 404);
  assert.equal(legacy.body.averageFps, undefined);
  assert.equal(legacy.body.requirements.components.cpu.minimum.method, 'listed');
  assert.equal(legacy.body.requirements.components.gpu.minimum.method, 'listed');
  assert.equal(legacy.body.requirements.components.ram.recommended.status, 'below');
  const enhanced = estimate(db, {
    ...payload, gameId: enhancedId, gpuId: gpuId('GeForce GTX 980'), graphicsPreset: 'high'
  });
  assert.equal(enhanced.status, 404);
  assert.equal(enhanced.body.averageFps, undefined);
  assert.equal(enhanced.body.requirements.edition, 'Grand Theft Auto V Enhanced');
  assert.equal(enhanced.body.requirements.components.ram.minimum.status, 'meets');
  assert.equal(enhanced.body.requirements.recommended.ramGb, 16);
  assert.ok(!graphicsSettings(db, enhancedId).presets.some(item => item.value === 'legacy-2015'));
  const mobileGpuId = ensureHardware(db, 'gpu', 'GeForce test Laptop GPU', 'Mobile');
  const setIndex = db.prepare('UPDATE graphics_cards SET g3d_mark=? WHERE id=?');
  setIndex.run(1000, request.gpuId);
  setIndex.run(5000, gpuId('GeForce GTX 660'));
  setIndex.run(4000, mobileGpuId);
  const mobile = estimate(db, { ...request, cpuId: cpuId('Intel Core i9-13980HX'), gpuId: mobileGpuId, ramGb: 8 });
  assert.equal(mobile.status, 404);
  assert.equal(mobile.body.requirements.components.cpu.minimum.status, 'unknown');
  assert.equal(mobile.body.requirements.components.gpu.minimum.status, 'meets');
  assert.equal(mobile.body.requirements.components.gpu.recommended.status, 'below');
  assert.match(mobile.body.requirements.note, /лимита мощности/);
});
