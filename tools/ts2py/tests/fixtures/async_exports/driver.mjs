// J103-UM5: Node's driver of tests/j103_um5.rs (`driver.py` is Python's, line for line).
const m = await import(new URL('./server.ts', import.meta.url));
const d = await import(new URL('./drafter.ts', import.meta.url));
const r = await import(new URL('./render.ts', import.meta.url));
const io = await import(new URL('./io.ts', import.meta.url));
const py = (b) => (b === true ? 'True' : b === false ? 'False' : b === null ? 'None' : b);
for (const name of ['sampling', 'empty', 'refused', 'fallback', 'boom', 'gate', 'tune', 'undeclared', 'list', 'badaction', 'unknown', 'interleave']) {
  const host = io.makeHost(name !== 'undeclared', (s) => d.note(s));
  const n = m.buildServer(host);
  await io.serve(host, name, m.FixtureError);
  console.log(name, n, '|', d.logLine());
}
const syncSampler = async (system, user) => 'sync ' + user;
console.log('render', await r.render('approve', 'notes', false, syncSampler), '|', d.logLine());
console.log('render list', await r.render(null, null, false), '|', d.logLine());
console.log('render none', await r.render('tune', 'notes', true, null), '|', d.logLine());
let out = await d.draft('notes', d.defaultChain(syncSampler, true));
console.log('draft', py(out.drafter), py(out.ok), py(out.text), py(out.handoff), '|', d.logLine());
out = await d.improve(['narrow'], 'notes', d.defaultChain(null, true, false));
console.log('improve', py(out.drafter), py(out.ok), py(out.text), py(out.handoff), '|', d.logLine());
console.log('ask', await new d.SamplingDrafter(syncSampler).ask('s', 'u'), await new d.EndpointDrafter('m2').ask('s', 'u'), '|', d.logLine());
try {
  await new d.SamplingDrafter(null).ask('s', 'u');
} catch (e) {
  console.log('ask error', e.message, py(e instanceof d.Unreachable), '|', d.logLine());
}
try {
  await r.render(7, 'x', false);
} catch (e) {
  console.log('render error', e.message, '|', d.logLine());
}
