// Readable, strong temporary passwords: three words + digits, ~70 bits.
const WORDS = ['amber','birch','cedar','delta','ember','flint','grove','harbor','indigo','juniper','kestrel','lantern','meadow','nectar','orchid','pebble','quartz','raven','sierra','tundra','umber','violet','willow','yonder','zephyr'];
export function tempPassword() {
  const pick = () => WORDS[Math.floor(crypto.getRandomValues(new Uint32Array(1))[0] / 2**32 * WORDS.length)];
  const num = String(crypto.getRandomValues(new Uint32Array(1))[0] % 900 + 100);
  const w = () => { const x = pick(); return x[0].toUpperCase() + x.slice(1); };
  return `${w()}-${w()}-${num}`;
}
