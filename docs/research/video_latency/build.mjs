// usage: node build.mjs REPO DEPS_DIR OUT_FILE   (DEPS_DIR: a folder where `npm ci` ran on frontend/package*.json)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const [repo, deps, out] = process.argv.slice(2);
const esbuild = createRequire(deps + '/')('esbuild');
writeFileSync(out + '.entry.js', `export { WindowVideoDecoder } from '${repo}/frontend/src/media/videoDecoder.js';`);
const virt = { name: 'virt', setup(b) {
  b.onLoad({ filter: /src[\/]i18n[\/]index\.js$/ }, () => ({ contents: 'export const t = (k) => k; export const serverError = (e) => e; export default { t };', loader: 'js' }));
  b.onResolve({ filter: /^virtual:/ }, a => ({ path: a.path, namespace: 'v' }));
  b.onLoad({ filter: /.*/, namespace: 'v' }, () => ({ contents: 'export default []', loader: 'js' }));
}};
await esbuild.build({ entryPoints: [out + '.entry.js'], bundle: true, format: 'iife', globalName: 'OD', outfile: out, plugins: [virt],
  define: { 'import.meta.env': '{}' }, loader: { '.json': 'json' }, nodePaths: [deps + '/node_modules'], logLevel: 'error' });
