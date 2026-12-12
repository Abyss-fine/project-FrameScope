import { legacyGameKey } from '../data/game-requirements.js';
import { legacyPilot as pilot } from '../data/gta-legacy-pilot.js';
import { ensureHardware } from '../db/seed.js';
import { digest, insertBenchmark, sourceId } from './importers.js';
import { manufacturer } from './normalize.js';

function readChart(html, index) {
  // Читаем поля как текст. JavaScript страницы никогда не выполняется.
  const chartData = html.match(/var\s+data\s*=\s*\[([\s\S]*?)\];\s*var\s+groups\s*=/)?.[1];
  const tables = chartData?.match(/\[\[[\s\S]*?\]\]/g);
  if (tables?.length !== 8 || !new RegExp(`chartdraw\\(\\s*${index},`).test(html)) {
    throw Error(`Изменилась схема графика Overclockers (${index}).`);
  }
  const rowPattern = /\['([^'\r\n]+)',\s*\d+,\s*\d+,\s*\d+,\s*(\d+),\s*(\d+)\]/g;
  const table = tables[index].slice(1, -1);
  const rows = [...table.matchAll(rowPattern)].map(([, label, minimum, average]) => ({
    label, minimumFps: Number(minimum), averageFps: Number(average)
  }));
  if (!rows.length || table.replace(rowPattern, '').replace(/[\s,]/g, '') ||
      rows.some(row => row.averageFps <= 0 || row.minimumFps > row.averageFps)) {
    throw Error(`Некорректные значения графика Overclockers (${index}).`);
  }
  return rows;
}

function readGpuTest(row, width, height) {
  const match = row.label.match(/^((?:GeForce|Radeon) .+) (\d+) Мбайт \((\d+)\/(\d+)\)$/u);
  if (!match) throw Error(`Не ожидается такой формат GPU: ${row.label}`);
  const [, gpu, memory, coreClock, memoryClock] = match;
  return {
    ...row, series: 'gpu', gpu, cpu: pilot.referenceCpu, width, height,
    vramMb: Number(memory), gpuClockMhz: Number(coreClock), gpuMemoryClockMhz: Number(memoryClock), cpuClockMhz: 4000
  };
}

function readCpuTest(row) {
  const match = row.label.match(/^(.+?) @ (\d+) МГц$/u);
  if (!match) throw Error(`Не ожидается такой формат CPU: ${row.label}`);
  const [, model, clock] = match;
  const cpu = /^(Core|Pentium) /.test(model) ? `Intel ${model}` : `AMD ${model.replace(/ (?:BE|ВЕ)$/u, '')}`;
  return {
    ...row, series: 'cpu', gpu: pilot.referenceGpu, cpu, width: 1920, height: 1080,
    vramMb: 4096, gpuClockMhz: 1126, gpuMemoryClockMhz: 7012, cpuClockMhz: Number(clock)
  };
}

export function importLegacyPilot(db, { gpuHtml, cpuHtml }) {
  const rows = [
    ...readChart(gpuHtml, 2).map(row => readGpuTest(row, 1920, 1080)),
    ...readChart(gpuHtml, 4).map(row => readGpuTest(row, 2560, 1440)),
    ...readChart(cpuHtml, 6).map(readCpuTest)
  ];
  const externalKey = row => `${row.series}:${row.width}x${row.height}:${row.label}`;
  if (new Set(rows.map(externalKey)).size !== rows.length ||
    !rows.some(row => row.series === 'cpu' && row.cpu === pilot.referenceCpu) ||
    ![1920, 2560].every(width => rows.some(row => row.series === 'gpu' && row.width === width && row.gpu === pilot.referenceGpu))) {
    throw Error('В источнике нет подтверждённого пересечения серий или найдены дубли.');
  }
  const version = 'gta-legacy-2015:' + digest(JSON.stringify(rows));
  return db.transaction(() => {
    const game = db.prepare('SELECT id FROM games WHERE identity_key=?').get(legacyGameKey);
    if (!game) throw Error('Сначала инициализируй каталог игр FrameScope.');
    const source = sourceId(db, pilot.sourceName, pilot.gpuUrl, 'Опубликованный обзор', version, 'measured');
    let inserted = 0;
    for (const row of rows) {
      const cpuId = ensureHardware(db, 'cpu', row.cpu);
      db.prepare("UPDATE processors SET form_factor='Desktop' WHERE id=? AND form_factor IS NULL").run(cpuId);
      const gpuId = ensureHardware(db, 'gpu', row.gpu, 'Desktop');
      inserted += insertBenchmark(db, {
        game_id: game.id, cpu_id: cpuId, gpu_id: gpuId, ram_gb: pilot.ramGb,
        resolution_width: row.width, resolution_height: row.height, graphics_preset: pilot.preset,
        ray_tracing_mode: 'off', upscaling_mode: 'off', frame_generation_mode: 'off',
        average_fps: row.averageFps, source_id: source, data_type: 'measured',
        external_key: externalKey(row), source_url: row.series === 'gpu' ? pilot.gpuUrl : pilot.cpuUrl,
        os: 'windows', game_version: pilot.version,
        driver: row.series === 'gpu' ? (manufacturer(row.gpu) === 'NVIDIA' ? '350.12 WHQL' : 'Catalyst 15.4 Beta') : null,
        conditions_json: JSON.stringify({
          series: row.series, publishedAt: pilot.publishedAt, minimumFps: row.minimumFps,
          cpuClockMhz: row.cpuClockMhz, gpuClockMhz: row.gpuClockMhz, gpuMemoryClockMhz: row.gpuMemoryClockMhz,
          vramMb: row.vramMb, memoryType: '2 × 4 ГБ DDR3, XMP выключен',
          graphicsApi: 'DirectX 11', captureMethod: 'FRAPS, отдельная тестовая сцена',
          osDetail: row.series === 'gpu' ? 'Windows 7 x64 SP1' : null,
          cpuMode: row.series === 'gpu' ? 'Turbo Boost и Hyper-Threading выключены' : null,
          graphicsSettings: 'FXAA, AF ×16, очень высокие текстуры, стандартное качество травы'
        })
      });
    }
    return { source: pilot.sourceName, version, records: rows.length, inserted, duplicates: rows.length - inserted };
  })();
}
