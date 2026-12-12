import cpuCatalog from './cpu-catalog.json' with { type: 'json' };

export const hardwareIndexes = {
  cpu: { name: 'Игровой индекс InnoReviews', url: cpuCatalog.source.url, field: 'inno_gaming_score' },
  gpu: {
    name: 'G3D Mark в PC Game FPS Dataset',
    url: 'https://github.com/emilioagustin83/pc-game-fps-dataset',
    field: 'g3d_mark'
  }
};
