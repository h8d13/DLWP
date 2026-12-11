// Golden statue (Buff Container) buffs collected per player, from the hero's stat breakdown.
// Each statue buff type and level is one entry in m_vecStatViewerModifierValues, keyed by a source id,
// whose value is the total gained: value / one buff's value = buffs picked up.
// Buff values per level: /v1/assets/misc-entities (is_permanent_pickup) and the Deadlock wiki.
// Sinner's Sacrifice jackpots grant the same buffs under the same source ids, so they are counted here too,
// and so are Violet's sketches (her own permanent pickups).
// statueWorth() prices those buffs against shop items, for the tooltip on the Statues stat.

// One entry per buff. types: the stat types it is written under (ability range also sets ability radius).
// units: one buff's value at level 1 / 2 / 3. shop: the item stat it is priced against (see shopRates).
// scale: buff value -> the unit shown and sold in the shop (move speed is stored in inches per second).
const BUFFS = [
  {label: 'Max Health', types: [46], units: [15, 20, 30], shop: 'Bonus Health'},
  {label: 'Weapon Damage', types: [20], units: [3, 4, 6], shop: 'Weapon Damage', pct: true},
  {label: 'Fire Rate', types: [96], units: [1.5, 2, 2.5], shop: 'Fire Rate', pct: true},
  {label: 'Max Ammo', types: [65], units: [3, 5, 7], shop: 'Max Ammo', pct: true},
  {label: 'Spirit Power', types: [170], units: [2, 3, 4], shop: 'Spirit Power'},
  {label: 'Cooldown Reduction', types: [104], units: [0.5, 0.75, 1], shop: 'Ability Cooldown Reduction', pct: true},
  {label: 'Ability Range', types: [135, 138], units: [0.5, 0.75, 1], shop: 'Ability Range', pct: true},
  {label: 'Bullet Resist', types: [36], units: [0.5, 1, 1.5], shop: 'Bullet Resist', pct: true},
  {label: 'Spirit Resist', types: [33], units: [0.5, 1, 1.5], shop: 'Spirit Resist', pct: true},
  {label: 'Move Speed', types: [70], units: [3.937, 7.874, 15.748], shop: 'Move Speed', scale: 1 / 39.37, suffix: ' m/s'},
];
const BY_TYPE = {};
for (const b of BUFFS) for (const t of b.types) BY_TYPE[t] = b;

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
  // level 3, from the demo of match 151851982 (2026-12-11)
  [0xacfa22af, 30], [0x2ba1975e, 15.748], [0x89fe7a02, 1], [0xb67a2d93, 2.5], [0x6a3de926, 7],
  [0x876745dc, 1], [0x1d17a7ba, 4], [0xe2638615, 1.5], [0x54d5e57c, 1.5], [0xcd8590f7, 6],
  // Violet's sketch pickups (pickup_artist_drawing_*), part of her kit: counted like statue buffs
  [0xe89e26f2, 7.874],
]);

// Other sources (in case a patch changes the ids) are learned when one grows by exactly one buff of the level the
// game clock says statues drop right now (level 2 from 10:00, level 3 from 30:00).
const learned = new Map();
const last = new Map();  // `${entity}:${source}` -> value

const close = (a, b) => Math.abs(a - b) < 0.01;

export function countStatues(players, gameTime) {
  const level = gameTime == null ? null : gameTime >= 1800 ? 2 : gameTime >= 600 ? 1 : 0;
  for (const p of players) {
    let n = 0;
    const buffs = new Map();  // BUFFS entry -> {n: buffs picked up, total: stat gained}
    for (const [src, type, value] of p.statbuffs || []) {
      const key = `${p.entity}:${src}`, prev = last.get(key) || 0, buff = BY_TYPE[type];
      last.set(key, value);
      let unit = KNOWN.get(src) || learned.get(src);
      if (!unit && level != null && buff && close(value - prev, buff.units[level])) {
        unit = buff.units[level];
        learned.set(src, unit);
      }
      if (!unit) continue;
      const count = Math.round(value / unit);
      n += count;
      if (!buff) continue;
      const b = buffs.get(buff) || {n: 0, total: 0};
      b.n += count; b.total += value;
      buffs.set(buff, b);
    }
    p.statues = n;
    p.statue_buffs = buffs;
  }
}

// What one point of each stat costs in the shop: the cheapest way to buy it among the tier I-II items,
// counting an item's whole price for that one stat. Read from the item data, so it follows game patches.
let ratedItems = null, rates = {};

function shopRates(items) {
  if (items === ratedItems) return rates;
  ratedItems = items; rates = {};
  for (const it of Object.values(items || {})) {
    const sold = it.shop ?? !/^upgrade_|disabled/i.test(it.name || '');  // shop: absent in item data from before it was exported
    if (it.type !== 'upgrade' || !sold || !it.cost || !(it.tier <= 2)) continue;
    for (const [label, text] of it.stats || []) {
      const m = /^\+?(\d+(?:\.\d+)?)\s*(%?)/.exec(text);
      const buff = m && Number(m[1]) > 0 && BUFFS.find(b => b.shop === label && !!b.pct === !!m[2]);
      if (!buff) continue;
      const souls = it.cost / Number(m[1]);
      if (!rates[buff.label] || souls < rates[buff.label]) rates[buff.label] = souls;
    }
  }
  return rates;
}

// A player's statue buffs and what they would cost in the shop:
// {souls, rows: [{label, n, amount: '+45', souls}]}.
// A buff no shop item sells has souls: null and is left out of the total.
export function statueWorth(p, items) {
  const prices = shopRates(items), rows = [];
  let souls = 0;
  for (const buff of BUFFS) {
    const got = p.statue_buffs && p.statue_buffs.get(buff);
    if (!got) continue;
    const total = got.total * (buff.scale || 1), price = prices[buff.label];
    const worth = price ? total * price : null;
    souls += worth || 0;
    rows.push({label: buff.label, n: got.n, souls: worth,
               amount: `+${Number(total.toFixed(2))}${buff.pct ? '%' : buff.suffix || ''}`});
  }
  return {souls, rows};
}
