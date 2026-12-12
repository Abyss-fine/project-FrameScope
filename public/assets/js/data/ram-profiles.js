export const ramProfiles = Object.entries({
  DDR3: [1333, 1600, 1866, 2133],
  DDR4: [2133, 2400, 2666, 2933, 3200, 3600, 4000],
  DDR5: [4800, 5200, 5600, 6000, 6400, 7200, 8000]
}).flatMap(([type, speeds]) => speeds.map(speed => ({
  id: `${type.toLowerCase()}-${speed}`,
  label: `${type}-${speed}`,
  type,
  speed
})));
