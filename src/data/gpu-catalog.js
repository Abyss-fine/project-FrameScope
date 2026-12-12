import catalog from './gpu-catalog.json' with { type: 'json' };
import { hardwareIdentity } from '../services/normalize.js';

export const desktopGpuScores = new Map(catalog.desktop.map(([model, score]) =>
  [hardwareIdentity(model, 'gpu', 'Desktop'), score]));
export const curatedGpuKeys = [
  ...desktopGpuScores.keys(),
  ...catalog.mobile.map(model => hardwareIdentity(model, 'gpu', 'Mobile'))
];
export const desktopGpuIndex = { name: 'Индекс растеризации InnoReviews', url: catalog.source.url, field: 'inno_rasterization' };
