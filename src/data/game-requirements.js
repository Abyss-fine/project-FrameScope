export const legacyGameKey = 'steam:271590';
export const enhancedGameKey = 'steam:3240220';
export const requirementsSource = {
  name: 'Rockstar Games',
  url: 'https://support.rockstargames.com/articles/lMQXeP2Z1mN3g9oZiBZFR/grand-theft-auto-v-pc-system-requirements'
};

// CPU и GPU в каждом списке — альтернативы. VRAM относится к указанному варианту GPU.
export const gameRequirements = {
  [legacyGameKey]: {
    edition: 'Grand Theft Auto V Legacy',
    minimum: {
      cpu: ['Intel Core 2 Quad Q6600', 'AMD Phenom 9850'],
      gpu: [['GeForce 9800 GT', 1], ['Radeon HD 4870', 1]],
      ramGb: 4, os: 'Windows 10 64-bit', storage: '125 ГБ HDD'
    },
    recommended: {
      cpu: ['Intel Core i5-3470', 'AMD FX-8350'],
      gpu: [['GeForce GTX 660', 2], ['Radeon HD 7870', 2]],
      ramGb: 8, os: 'Windows 10 64-bit', storage: '125 ГБ HDD'
    }
  },
  [enhancedGameKey]: {
    edition: 'Grand Theft Auto V Enhanced',
    minimum: {
      cpu: ['Intel Core i7-4770', 'AMD FX-9590'],
      gpu: [['GeForce GTX 1630', 4], ['Radeon RX 6400', 4]],
      ramGb: 8, os: 'Windows 10 64-bit (1909+)', storage: '105 ГБ SSD'
    },
    recommended: {
      cpu: ['Intel Core i5-9600K', 'AMD Ryzen 5 3600'],
      gpu: [['GeForce RTX 3060 8GB', 8], ['Radeon RX 6600 XT', 8]],
      ramGb: 16, ramNote: 'двухканальный режим',
      os: 'Windows 11 64-bit', storage: '105 ГБ SSD с DirectStorage'
    }
  }
};
