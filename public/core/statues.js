// Golden statue (Buff Container) buffs collected per player, from the hero's stat breakdown.
// Each statue buff type and level is one entry in m_vecStatViewerModifierValues, keyed by a source id,
// whose value is the total gained: value / one buff's value = buffs picked up.
// Buff values per level: /v1/assets/misc-entities (is_permanent_pickup) and the Deadlock wiki.

// stat type -> one buff's value at level 1 / 2 / 3
const UNITS = {
  46: [15, 20, 30],              // max health
  70: [3.937, 7.874, 15.748],    // move speed
  135: [0.5, 0.75, 1], 138: [0.5, 0.75, 1],  // ability range / radius
  65: [3, 5, 7],                 // max ammo
  96: [1.5, 2, 2.5],             // fire rate
  170: [2, 3, 4],                // spirit power
  104: [0.5, 0.75, 1],           // cooldown reduction
  36: [0.5, 1, 1.5], 33: [0.5, 1, 1.5],  // bullet / spirit resist
  20: [3, 4, 6],                 // weapon damage
};

// source id -> one buff's value, identified on a live match (2026-12-10)
const KNOWN = new Map([
  [0x1237bfcf, 15], [0x6a33847a, 20],
  [0x5d17ca9a, 3.937], [0x4896ea93, 7.874],
  [0x78c9422c, 0.5], [0x57758b26, 0.75],
  [0xac332c53, 3], [0x9a87ab5d, 5],
  [0x8bcd2ddb, 1.5], [0x170c5804, 2],
  [0x8339c73d, 2], [0xedfe8ee6, 3],
  [0x3521df71, 0.5], [0x354fdae6, 0.75],
  [0xcb15f544, 0.5], [0x397142a8, 1], [0xbe20be7b, 0.5], [0x62ce55ce, 1],
  [0x3f1d680a, 3], [0x5577b79f, 4],
]);

// Other sources (mostly level 3) are learned when one grows by exactly one buff of the level the
// game clock says statues drop right now (level 2 from 10:00, level 3 from 30:00).
const learned = new Map();
const last = new Map();  // `${entity}:${source}` -> value

const close = (a, b) => Math.abs(a - b) < 0.01;

export function countStatues(players, gameTime) {
  const level = gameTime == null ? null : gameTime >= 1800 ? 2 : gameTime >= 600 ? 1 : 0;
  for (const p of players) {
    let n = 0;
    for (const [src, type, value] of p.statbuffs || []) {
      const key = `${p.entity}:${src}`, prev = last.get(key) || 0;
      last.set(key, value);
      let unit = KNOWN.get(src) || learned.get(src);
      if (!unit && level != null && UNITS[type] && close(value - prev, UNITS[type][level])) {
        unit = UNITS[type][level];
        learned.set(src, unit);
      }
      if (unit) n += Math.round(value / unit);
    }
    p.statues = n;
  }
}
