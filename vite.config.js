import { defineConfig } from 'vite';
import { readdirSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

// Generates dist/sw.js with a precache list of every emitted file (JS, CSS, workers, worklet,
// WASM-bearing chunks, icons, manifest) so the app works offline after the first load.
function serviceWorker() {
  let outDir;
  return {
    name: 'root-service-worker',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      const files = [];
      const walk = (dir) => {
        for (const f of readdirSync(dir)) {
          const p = join(dir, f);
          if (statSync(p).isDirectory()) walk(p);
          else files.push(p);
        }
      };
      walk(outDir);
      const hash = createHash('sha256');
      const list = files
        .map((p) => relative(outDir, p).split('\\').join('/'))
        .filter((f) => f !== 'sw.js' && !f.endsWith('.map') && f !== '.htaccess')
        .sort();
      for (const f of list) hash.update(f + readFileSync(join(outDir, f)).length);
      const version = hash.digest('hex').slice(0, 12);
      const tpl = readFileSync('sw.template.js', 'utf8')
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(['./', ...list.map((f) => './' + f)], null, 2));
      writeFileSync(join(outDir, 'sw.js'), tpl);
      console.log(`[sw] precached ${list.length} files, version ${version}`);
    },
  };
}

export default defineConfig({
  base: './',
  build: {
    target: ['es2020', 'safari15'],
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 4000,
  },
  worker: { format: 'es' },
  plugins: [serviceWorker()],
  test: { testTimeout: 60000 },
});
