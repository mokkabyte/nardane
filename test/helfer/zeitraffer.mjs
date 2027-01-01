// Zeitraffer für den Testserver (NODE_OPTIONS=--import=…): Auf SIGUSR2 ist die Zeit bis zum nächsten langen Termin (ab fünf Minuten)
// vergangen, und er ist fällig. Kurze Wartezeiten laufen normal.
const { setTimeout: echt, clearTimeout: weg } = globalThis, uhr = Date.now;
const termine = new Map();
let vor = 0;
Date.now = () => uhr() + vor;
globalThis.setTimeout = (f, ms, ...a) => {
  const t = echt(f, ms, ...a);
  if (ms >= 5 * 60e3) termine.set(t, { ms, um: Date.now() + ms, f: () => f(...a) });
  return t;
};
globalThis.clearTimeout = t => { termine.delete(t); weg(t); };
process.on('SIGUSR2', () => {
  const [t, x] = [...termine].sort((a, b) => a[1].um - b[1].um)[0] || [];
  if (!t) return console.log('Zeitraffer: nichts geplant');
  clearTimeout(t);
  vor += Math.max(0, x.um - Date.now());
  console.log(`Zeitraffer: ${Math.round(x.ms / 60e3)} min`);
  x.f();
});
