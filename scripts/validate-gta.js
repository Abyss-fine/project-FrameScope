import { openDatabase } from '../src/db/database.js';
import { legacyPilotRows } from '../src/repositories/benchmarks.js';
import { interpolateSeries } from '../src/services/gta-pilot.js';
import { desktopGpuIndex } from '../src/data/gpu-catalog.js';

const db = openDatabase();
try {
  const rows = legacyPilotRows(db);
  if (!rows.length) throw Error('Сначала выполни npm.cmd run pilot:gta.');
  const groups = [['cpu', 1920, 1080], ['gpu', 1920, 1080, desktopGpuIndex], ['gpu', 2560, 1440, desktopGpuIndex]];
  const round = value => Math.round(value * 100) / 100;
  const results = [];
  for (const [kind, width, height, index] of groups) {
    const series = rows.filter(row => row.series === kind && row.resolution_width === width && row.resolution_height === height);
    const cases = [];
    for (const row of series) {
      const prediction = interpolateSeries(series, kind, {
        id: row[kind + '_id'], manufacturer: row[kind + '_brand'], form_factor: 'Desktop',
        inno_gaming_score: row.cpu_score, identity_key: row.gpu_key
      }, index);
      if (!prediction) continue;
      const predictedFps = Math.round(prediction.averageFps);
      cases.push({
        model: row[kind + '_model'], measuredFps: row.average_fps, predictedFps,
        errorFps: Math.abs(predictedFps - row.average_fps),
        nearestErrorFps: Math.abs(prediction.nearest.average_fps - row.average_fps)
      });
    }
    const average = key => cases.length ? round(cases.reduce((sum, item) => sum + item[key], 0) / cases.length) : null;
    results.push({
      series: kind, resolution: `${width}x${height}`,
      tested: cases.length, total: series.length, maeFps: average('errorFps'), nearestMaeFps: average('nearestErrorFps'),
      maxErrorFps: cases.length ? Math.max(...cases.map(item => item.errorFps)) : null, cases
    });
  }
  console.log(JSON.stringify({ datasetVersion: rows[0].dataset_version, validation: 'leave-one-out', results }, null, 2));
  if (!results.every(group => group.tested > 0)) {
    console.error('Не во всех сериях есть проверяемые прогнозы по индексам InnoReviews.');
    process.exitCode = 1;
  }
} finally {
  db.close();
}
