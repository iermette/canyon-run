// Mapping vehicle → exhaust recording by engine character (layout, aspiration, redline).
// Source: sathyaram/exhaustnotes (30 real recordings, CC-BY-4.0)
// The resolver uses a two-tier strategy:
//   1. Explicit rules for known brands/models with distinctive engine characters
//   2. Fallback by engine layout + aspiration when no explicit rule matches

const CLIPS = {
  'shelbygt350': { layout: 'V8', cyl: 8, asp: 'NA', redline: 8250 },
  'audittrs':    { layout: 'I5', cyl: 5, asp: 'Turbo', redline: 7000 },
  'panamaraturbo': { layout: 'V8', cyl: 8, asp: 'Twin-Turbo', redline: 6700 },
  'toyota86':    { layout: 'F4', cyl: 4, asp: 'NA', redline: 7400 },
  'm4':          { layout: 'I6', cyl: 6, asp: 'Twin-Turbo', redline: 7600 },
  'camarozl1':   { layout: 'V8', cyl: 8, asp: 'Supercharged', redline: 6400 },
  'huracan':     { layout: 'V10', cyl: 10, asp: 'NA', redline: 8500 },
  'golfgti':     { layout: 'I4', cyl: 4, asp: 'Turbo', redline: 6500 },
  'nissangtr':   { layout: 'V6', cyl: 6, asp: 'Twin-Turbo', redline: 7000 },
  'lc500':       { layout: 'V8', cyl: 8, asp: 'NA', redline: 7300 },
  'corvette':    { layout: 'V8', cyl: 8, asp: 'NA', redline: 6600 },
  'hellcat':     { layout: 'V8', cyl: 8, asp: 'Supercharged', redline: 6200 },
  'e63':         { layout: 'V8', cyl: 8, asp: 'Twin-Turbo', redline: 7000 },
  'fordgt':      { layout: 'V6', cyl: 6, asp: 'Twin-Turbo', redline: 7000 },
  'stinger':     { layout: 'V6', cyl: 6, asp: 'Twin-Turbo', redline: 6500 },
  '720s':        { layout: 'V8', cyl: 8, asp: 'Twin-Turbo', redline: 8200 },
  'audir8':      { layout: 'V10', cyl: 10, asp: 'NA', redline: 8700 },
  'maseratigt':  { layout: 'V8', cyl: 8, asp: 'NA', redline: 7500 },
  'velostern':   { layout: 'I4', cyl: 4, asp: 'Turbo', redline: 6750 },
  'giulia':      { layout: 'V6', cyl: 6, asp: 'Twin-Turbo', redline: 6500 },
  'ferrari458':  { layout: 'V8', cyl: 8, asp: 'NA', redline: 9000 },
  'ctsv':        { layout: 'V8', cyl: 8, asp: 'Supercharged', redline: 6200 },
  'lexuslfa':    { layout: 'V10', cyl: 10, asp: 'NA', redline: 9000 },
  'ftype':       { layout: 'V8', cyl: 8, asp: 'Supercharged', redline: 6500 },
  'continentalgt': { layout: 'W12', cyl: 12, asp: 'Twin-Turbo', redline: 6000 },
  'amggtr':      { layout: 'V8', cyl: 8, asp: 'Twin-Turbo', redline: 7000 },
  'vantage2010': { layout: 'V8', cyl: 8, asp: 'NA', redline: 7300 },
  'viper':       { layout: 'V10', cyl: 10, asp: 'NA', redline: 6200 },
  '911gt2rs':    { layout: 'F6', cyl: 6, asp: 'Twin-Turbo', redline: 7200 },
  'focusrs':     { layout: 'I4', cyl: 4, asp: 'Turbo', redline: 6800 },
};

// Explicit rules: [regex on vehicle id, clip id]
const RULES = [
  // American muscle / supercharged V8s
  [/^dodge-(viper|challenger|daytona|demon)/, 'hellcat'],
  [/^mustang/, 'shelbygt350'],
  [/^camaro/, 'camarozl1'],
  [/^corvette/, 'corvette'],
  [/^cadillac-(cts-v|xlr-v)/, 'ctsv'],
  [/^pontiac-(gto|firebird)/, 'shelbygt350'],
  
  // Italian exotics
  [/^ferrari/, 'ferrari458'],
  [/^lamborghini/, 'huracan'],
  
  // German performance
  [/^porsche-911/, '911gt2rs'],
  [/^porsche-(718|cayman|boxster)/, '911gt2rs'],
  [/^bmw-m[2345]/, 'm4'],
  [/^mercedes-amg|^mb-amg/, 'amggtr'],
  [/^audi-r8/, 'audir8'],
  [/^audi-(rs|tt)/, 'audittrs'],
  
  // Japanese sports
  [/^toyota-(gr86|gt86|86|supra)/, 'toyota86'],
  [/^subaru-(brz|impreza)/, 'toyota86'],
  [/^nissan-(gtr|skyline|silvia|350z|370z)/, 'nissangtr'],
  [/^lexus-lfa/, 'lexuslfa'],
  [/^lexus-(is-f|rc-f|lc500)/, 'lc500'],
  [/^honda-(civic|integra|nsx|s2000)/, 'focusrs'],
  [/^mazda-(rx7|rx8|mx5)/, 'toyota86'],
  [/^mitsu-(evo|3000gt)/, 'audittrs'],
  
  // British GT / luxury
  [/^aston/, 'vantage2010'],
  [/^jaguar/, 'ftype'],
  [/^lotus/, '911gt2rs'],
  [/^mclaren/, '720s'],
  
  // French / other European
  [/^peugeot-(205|306|405)/, 'golfgti'],
  [/^peugeot/, 'focusrs'],
  [/^renault-(clio|megane|r5)/, 'velostern'],
  [/^renault/, 'focusrs'],
  [/^alpine/, 'focusrs'],
  [/^bugatti/, 'continentalgt'],
  [/^koenigsegg/, '720s'],
  
  // Hot hatches / tuned I4s
  [/^hyundai-(elantra|i30|veloster)/, 'velostern'],
  [/^volkswagen|^vw/, 'golfgti'],
  
  // Hybrids / EVs (silent or electric whine — map to null for now)
  [/^tesla|^rimac|^lucid|^hyundai-ioniq5-n|^kia-ev6-gt|^xiaomi-su7-ultra|^yangwang-u9/, null],
];

// Fallback by engine character when no explicit rule matches.
// This is a best-effort mapping; the user can override per-vehicle if needed.
function fallbackByCharacter(vehicle) {
  // If we have stats, use them to guess layout/aspiration/redline
  const stats = vehicle.stats || {};
  const redline = stats.redline || 7000; // default assumption
  
  // Simple heuristic: high-revving NA → sports clip, turbo → torquey clip
  if (redline >= 8500) return 'ferrari458'; // high-revving V8/V10/V12
  if (redline >= 7500) return '911gt2rs';   // flat-6 / I6 turbo
  return 'focusrs'; // generic turbo I4
}

/**
 * Resolve a vehicle to its exhaust recording clip id.
 * @param {Object|string} vehicle - Vehicle object or vehicle id string
 * @returns {string|null} Clip id, or null for EVs/silent vehicles
 */
export function soundFor(vehicle) {
  const id = typeof vehicle === 'string' ? vehicle : (vehicle?.id || '');
  
  // Try explicit rules first
  for (const [regex, clipId] of RULES) {
    if (regex.test(id)) return clipId;
  }
  
  // Fallback by engine character
  return fallbackByCharacter(typeof vehicle === 'object' ? vehicle : {});
}

/**
 * Get the playback rate for a given RPM and clip.
 * Formula from exhaustnotes: rate = rpm × 1.35 / redline
 * @param {number} rpm - Engine RPM
 * @param {string} clipId - Clip id
 * @returns {number} Playback rate (clamped to [0.65, 1.55])
 */
export function playbackRate(rpm, clipId) {
  const clip = CLIPS[clipId];
  if (!clip) return 1.0; // fallback
  
  const rate = rpm * 1.35 / clip.redline;
  return Math.max(0.65, Math.min(1.55, rate));
}

/**
 * Get all available clip ids.
 * @returns {string[]} Sorted list of clip ids
 */
export function allClips() {
  return Object.keys(CLIPS).sort();
}