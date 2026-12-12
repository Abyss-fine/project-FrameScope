import { hardwareIdentity } from '../services/normalize.js';

const cpu = 'AMD Ryzen 9 9900X';
const rtx5090 = 'NVIDIA GeForce RTX 5090';
const rtx3060Ti = 'NVIDIA GeForce RTX 3060 Ti';

export const ramReferenceSource = {
  name: 'PC Gamer',
  url: 'https://www.pcgamer.com/hardware/memory/rampocalypse-be-damned-ive-tested-a-range-of-games-to-see-if-slow-ddr5-will-ruin-my-gaming-experience/',
  license: 'Опубликованный обзор'
};

// Средний FPS в парных тестах PC Gamer. Very High в CS2 соответствует верхнему пресету FrameScope.
export const ramReferenceTests = [
  // Steam App ID, GPU, разрешение, пресет, FPS на DDR5-4800, FPS на DDR5-6000.
  ['990080', rtx5090, '1920x1080', 'ultra', 154, 183],
  ['990080', rtx5090, '2560x1440', 'ultra', 140, 157],
  ['990080', rtx5090, '3840x2160', 'ultra', 131, 130],
  ['990080', rtx3060Ti, '1920x1080', 'low', 149, 160],
  ['990080', rtx3060Ti, '1920x1080', 'medium', 130, 138],
  ['990080', rtx3060Ti, '1920x1080', 'high', 110, 111],
  ['990080', rtx3060Ti, '1920x1080', 'ultra', 93, 94],
  ['730', rtx5090, '1920x1080', 'ultra', 363, 392],
  ['730', rtx5090, '2560x1440', 'ultra', 374, 376],
  ['730', rtx5090, '3840x2160', 'ultra', 320, 324],
].map(([steamId, gpu, resolution, preset, slowFps, fastFps]) => ({
  gameKey: `steam:${steamId}`, cpuKey: hardwareIdentity(cpu, 'cpu'),
  gpuKey: hardwareIdentity(gpu, 'gpu', 'Desktop'), resolution, preset, slowFps, fastFps,
  ramGb: 32, slowSpeed: 4800, fastSpeed: 6000
}));
