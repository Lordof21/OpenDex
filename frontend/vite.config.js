import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import os from 'os';
import obfuscator from 'vite-plugin-javascript-obfuscator';

// Dev-time proxy: the SPA talks to the FastAPI backend on :8710 without CORS
// friction; in the Tauri build the same origins apply.
// `npm run dev`: hand the page the backend's per-user API token (backend/app/api/auth.py writes
// ~/.opendex/api-token, 0600) at dev-server start — start the backend first, as docs/DEVELOPMENT.md says.
function devApiToken() {
  try {
    return fs.readFileSync(path.join(os.homedir(), '.opendex', 'api-token'), 'utf8').trim() || null;
  } catch {
    return null;
  }
}

// `virtual:locale-meta`: [{ code, name }] read from every src/locales/*.json at build time. The language list needs only each
// language's own name; reading it from the (100 KB each) bundles made the first open of the picker stall while ~20 files
// were fetched and parsed. Adding a language file still needs no code change — the list is rebuilt from the folder.
function localeMeta() {
  const id = 'virtual:locale-meta';
  const resolved = `\0${id}`;
  const dir = path.resolve(__dirname, 'src/locales');
  return {
    name: 'opendex-locale-meta',
    resolveId: (source) => (source === id ? resolved : null),
    load(source) {
      if (source !== resolved) return null;
      const meta = fs
        .readdirSync(dir)
        .filter((file) => file.endsWith('.json'))
        .map((file) => {
          const full = path.join(dir, file);
          this.addWatchFile(full);
          return { code: file.replace(/\.json$/, ''), name: JSON.parse(fs.readFileSync(full, 'utf8'))['@dil.ad'] };
        });
      return `export default ${JSON.stringify(meta)};`;
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const isProduction = mode === 'production' || command === 'build';
  // The bundle is minified, not obfuscated: the project is open source. OPENDEX_OBFUSCATE=1 (or `build_release.py --obfuscate`) turns the
  // obfuscator below on.
  const obfuscate = isProduction && ['1', 'true'].includes(String(process.env.OPENDEX_OBFUSCATE || '').toLowerCase());

  return {
    plugins: [
      react(),
      localeMeta(),
      obfuscate && obfuscator({
        apply: 'build',
        options: {
          // Yalnız ucuz dönüşümler: derleme-zamanı isim gizleme ve sıkıştırma. Kaynak zaten herkese açık; korumanın asıl
          // maliyeti (kontrol akışı, ölü kod, string dizisi/RC4, string bölme) sıcak yolda kasılma yapıyordu: aynı döngüde
          // plain ≈ 1×, bu seçeneklerle ≈ 6–7× (2026-10-17 ölçümü). Bu yüzden onlar kapalı.
          compact: true,
          controlFlowFlattening: false,
          deadCodeInjection: false,
          stringArray: false,
          splitStrings: false,
          identifierNamesGenerator: 'hexadecimal',
          renameGlobals: false,
          // KAPALI: bu seçenek nesne değişmezlerinin alanlarını ifadenin DIŞINA çıkarır; `cond ? <X pkg={win.package}/> : …` gibi
          // koşullu JSX'te `win.package` koşul bakılmadan çalışıyor ve `win` yokken "Cannot read properties of undefined" ile
          // ekranı çökertiyordu (DexSettings: tüm pencereler küçükken). Üretim paketinde, geliştirmede görünmeyen hatalardı.
          transformObjectKeys: false,
          unicodeEscapeSequence: false,
          // The Tauri "devtools" Cargo feature is on (src-tauri/Cargo.toml), so the inspector works in the shipped app. The
          // options that fight an inspector are therefore left OFF: debugProtection (near-continuous `debugger;` breaks),
          // selfDefending (breaks the bundle once it is pretty-printed) and disableConsoleOutput (silences the console).
          debugProtection: false,
          selfDefending: false,
          disableConsoleOutput: false,
          numbersToExpressions: true,
          simplify: true,
        },
      }),
    ].filter(Boolean),
    define: {
      // The version the page shows: package.json's, held equal to the app's by backend/tests/test_version_sync.py.
      __APP_VERSION__: JSON.stringify(JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')).version),
      __OPENDEX_DEV_TOKEN__:
        command === 'serve' && mode !== 'test' && devApiToken() ? JSON.stringify(devApiToken()) : 'undefined',
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        'motion/react': 'framer-motion',
      },
    },
    build: {
      sourcemap: false,
      minify: 'esbuild',
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'framer-motion', 'zustand', 'lucide-react'],
          },
        },
      },
    },
    server: {
      // Loopback only and no CORS: with the default (`cors: true`, all interfaces) any web page — or any machine on the
      // LAN — could read dev-server responses, and the dev bundle carries the API token define above.
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      cors: false,
      open: false,
      proxy: {
        '/api': { target: 'http://127.0.0.1:8710', changeOrigin: true },
        '/ws': { target: 'ws://127.0.0.1:8710', ws: true },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: './tests/setup.js',
      fileParallelism: true, // test files run side by side in workers (one per CPU); the jsdom start-up per file dominates the time
    },
  };
});
