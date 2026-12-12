import { gameRequirements, requirementsSource } from '../data/game-requirements.js';
import { hardwareIndexes } from '../data/hardware-indexes.js';
import { hardwareIdentity, manufacturer } from './normalize.js';

function compareHardware(db, kind, hardware, models) {
  const index = hardwareIndexes[kind];
  const table = kind === 'cpu' ? 'processors' : 'graphics_cards';
  const byKey = db.prepare(`SELECT id, ${index.field} AS score FROM ${table} WHERE identity_key=?`);
  const alternatives = models.map(name => ({
    name, brand: manufacturer(name), ...byKey.get(hardwareIdentity(name, kind, 'Desktop'))
  }));
  const exact = alternatives.find(reference => reference.id === hardware.id);
  if (exact) return { status: 'meets', method: 'listed', reference: exact.name };
  // У InnoReviews разные шкалы CPU. G3D Mark сопоставим и для мобильных GPU.
  const comparable = hardware.form_factor === 'Desktop' || (kind === 'gpu' && hardware.form_factor === 'Mobile');
  if (!comparable || !(hardware[index.field] > 0)) return { status: 'unknown' };

  const sameBrand = alternatives.find(reference => reference.brand === hardware.manufacturer);
  const candidates = sameBrand?.score > 0 ? [sameBrand] : alternatives.filter(reference => reference.score > 0);
  if (!candidates.length) return { status: 'unknown' };
  const values = candidates.map(reference => hardware[index.field] >= reference.score);
  if (!values.every(value => value === values[0])) return { status: 'unknown' };
  if (!values[0] && candidates.length < alternatives.length && !(sameBrand?.score > 0)) {
    return { status: 'unknown' };
  }
  return {
    status: values[0] ? 'meets' : 'below', method: 'index',
    reference: candidates.map(item => item.name).join(' / '),
    index: { name: index.name, url: index.url }
  };
}

export function assessRequirements(db, gameKey, { cpu, gpu, cpuName, gpuName, ramGb }) {
  if (!Object.hasOwn(gameRequirements, gameKey)) return null;
  const profile = gameRequirements[gameKey];
  const components = { cpu: { model: cpu?.model ?? cpuName }, gpu: { model: gpu?.model ?? gpuName }, ram: { gb: ramGb } };
  for (const tier of ['minimum', 'recommended']) {
    const reference = profile[tier];
    components.cpu[tier] = cpu ? compareHardware(db, 'cpu', cpu, reference.cpu) : { status: 'unknown' };
    components.gpu[tier] = gpu ? compareHardware(db, 'gpu', gpu, reference.gpu.map(([model]) => model)) : { status: 'unknown' };
    components.ram[tier] = { status: ramGb >= reference.ramGb ? 'meets' : 'below', method: 'capacity' };
  }
  for (const kind of ['cpu', 'gpu']) {
    const component = components[kind];
    if (component.minimum.status === 'unknown' && component.recommended.status === 'meets') {
      component.minimum = { ...component.recommended, viaRecommended: true };
    }
  }
  let note = 'Сравнение по моделям и индексам даёт ориентир по CPU и GPU. Объём VRAM, режим памяти, ОС и накопитель можно сверить ниже.';
  if (gpu?.form_factor === 'Mobile') note += ' У ноутбука производительность GPU зависит от лимита мощности и охлаждения.';
  return {
    ...profile,
    source: requirementsSource,
    components,
    note
  };
}
