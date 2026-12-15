// `npm run flyout:report [out.md]` — writes every text of the tray panel, state by state, with the layout faults found.
// The real FlyoutApp runs on fake data (fakes.js) in a headless Edge at the panel's size (src-tauri/flyout.rs: 376×560).
// No picture is taken: rows are read from the DOM.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, loadConfigFromFile } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const out = path.resolve(process.argv[2] || path.join(root, '..', 'FLYOUT_METIN_DOKUMU.md'));
const EDGE = [
  process.env.EDGE_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find((candidate) => candidate && existsSync(candidate));
if (!EDGE) throw new Error('Microsoft Edge not found (set EDGE_PATH)');

const temp = mkdtempSync(path.join(os.tmpdir(), 'opendex-flyout-report-'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
process.chdir(root);   // tailwind.config.js content globs are relative

// The app's own plugins and aliases, but NOT its server settings: those proxy /api and /ws to the real backend.
const { config } = await loadConfigFromFile({ command: 'serve', mode: 'test' }, path.join(root, 'vite.config.js'));
const server = await createServer({
  configFile: false,
  root,
  cacheDir: path.join(temp, 'vite'),
  logLevel: 'error',
  plugins: config.plugins,
  resolve: config.resolve,
  define: { __OPENDEX_DEV_TOKEN__: 'null' },
  server: { host: '127.0.0.1', port: 5398, strictPort: false },
});
await server.listen();
const page = `${server.resolvedUrls.local[0]}scripts/flyout-report/index.html?flyout=1`;

const debugPort = 9300 + (process.pid % 600);
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(temp, 'edge')}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });

let socket;
let sequence = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve, reject) => {
  sequence += 1;
  pending.set(sequence, { resolve, reject });
  socket.send(JSON.stringify({ id: sequence, method, params }));
});
const evaluate = async (expression) => {
  const answer = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text);
  return answer.result.value;
};

try {
  let target;
  for (let i = 0; i < 80 && !target; i += 1) {
    await sleep(250);
    try {
      target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((t) => t.type === 'page');
    } catch { /* Edge is not up yet */ }
  }
  if (!target) throw new Error('Edge did not start');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const errors = [];
  socket.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.method === 'Page.screencastFrame') {
      send('Page.screencastFrameAck', { sessionId: data.params.sessionId }).catch(() => {});
      return;
    }
    if (data.method === 'Runtime.exceptionThrown') errors.push(data.params.exceptionDetails.exception?.description?.split('\n')[0]);
    const waiter = data.id && pending.get(data.id);
    if (!waiter) return;
    pending.delete(data.id);
    if (data.error) waiter.reject(new Error(data.error.message));
    else waiter.resolve(data.result);
  };
  await send('Runtime.enable');
  await send('Network.enable');
  // Images are not covered by the fake fetch: never let one reach a running backend.
  await send('Network.setBlockedURLs', { urls: ['*:8710/*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 376, height: 560, deviceScaleFactor: 1, mobile: false });
  await send('Page.enable');
  await send('Page.navigate', { url: page });
  let ready = false;
  for (let i = 0; i < 120 && !ready; i += 1) {
    await sleep(500);
    ready = await evaluate('Boolean(window.report)').catch(() => false);
  }
  if (!ready) throw new Error(`the panel did not load: ${errors.join(' | ')}`);

  // Headless draws no frames by itself, which leaves every animation at its first step (and the layout read from there).
  await send('Page.bringToFront');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Page.startScreencast', { format: 'jpeg', quality: 10, maxWidth: 60, maxHeight: 90 });
  await sleep(1000);
  if (!(await evaluate('Boolean(document.querySelector("#root > *"))'))) throw new Error(`the panel crashed: ${[...new Set(errors)].join(' | ')}`);
  const ids = await evaluate('window.report.ids');
  const results = [];
  for (const id of ids) results.push(await evaluate(`window.report.run(${JSON.stringify(id)})`));
  const unknown = await evaluate('window.report.unknown()');

  const hiddenOf = (r) => r.scroll.reduce((sum, s) => sum + s.hidden, 0);
  const summary = [
    '| Ekran | Kaydırmayla gizli (px) | Alttaki boşluk (px) | En büyük iç boşluk (px) | Kusur | 10 px ve altı yazı |',
    '|---|---|---|---|---|---|',
    ...results.map((r) => `| ${r.title} | ${hiddenOf(r) || '—'} | ${r.blankBottom} | ${r.gap} | ${r.faults.length || '—'} | ${r.tiny || '—'} |`),
  ];
  const sections = results.map((r) => [
    `## ${r.title}`,
    '',
    r.scroll.length ? r.scroll.map((s) => `- Kaydırma alanı: y=${s.top}'de başlıyor, görünen ${s.visible} px, içerik ${s.content} px (**${s.hidden} px gizli**)`).join('\n') : '- Kaydırma yok.',
    `- Alttaki boşluk: ${r.blankBottom} px · en büyük iç boşluk: ${r.gap} px`,
    ...r.menus.map((menu) => `- Menü ${menu}`),
    ...r.faults.map((fault) => `- ⚠ ${fault}`),
    '',
    '```text',
    ...r.lines.map((line) => `${line.fold ? '⤓' : ' '}${String(line.y).padStart(4)} │ ${line.text}`),
    '```',
  ].join('\n'));

  writeFileSync(out, [
    '# Flyout metin dökümü',
    '',
    'Üretildi: `npm run flyout:report` (frontend/scripts/flyout-report). Gerçek flyout bileşeni, sahte telefon verisiyle, 376×560.',
    'Gösterim: `[düğme]` · `[● seçili]` · `⟨seçili sekme⟩` · `{giriş alanı}` · `(●)/(○)` anahtar · `◇` yalnız ikon (erişilebilir adı yazar) · `⤓` kaydırmadan görünmez. Soldaki sayı: satırın üstten uzaklığı (px).',
    '',
    ...summary,
    '',
    ...sections,
    '',
    unknown.length ? `Sahte verisi olmayan istekler (boş yanıt aldı): ${unknown.join(', ')}` : '',
    errors.length ? `Sayfa hataları: ${[...new Set(errors)].join(' | ')}` : '',
  ].join('\n'));
  console.log(`${out}: ${results.length} states, ${results.reduce((n, r) => n + r.faults.length, 0)} faults, ${results.filter((r) => hiddenOf(r)).length} states need scrolling`);
  if (errors.length) console.log('page errors:', [...new Set(errors)].join(' | '));
} finally {
  socket?.close();
  try { execFileSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { edge.kill(); }
  await server.close();
  await sleep(300);
  try { rmSync(temp, { recursive: true, force: true }); } catch { /* Edge may still hold a file for a moment */ }
}
