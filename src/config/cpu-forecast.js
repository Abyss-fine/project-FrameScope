// Экспериментальная модель. Не калибрована, не выдаёт статистический интервал ошибки.
export const cpuForecastConfig = Object.freeze({
  version:'cpu-hybrid-v1',
  // Старый рендер Witcher 3 и ограниченный движком GTA V не считаем пределом CPU.
  allowedScopes:['cpu-oriented-test','low-preset-proxy'],
  modes:{ rayTracingMode:'off',upscalingMode:'off',frameGenerationMode:'off' }
});
