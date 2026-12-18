import { defineConfig } from 'vite';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

// [mobile] Fills the service worker's file list and build hash, so the installed app has every
// file cached after one visit and each new build replaces the old cache.
function swManifest() {
  let outDir;
  return {
    name: 'sw-manifest',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    writeBundle() {
      const files = [];
      const walk = d => readdirSync(d).forEach(f => { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(relative(outDir, p).replace(/\\/g, '/')); });
      walk(outDir);
      const list = files.filter(f => f !== 'sw.js').sort();
      const hash = createHash('sha256');
      list.forEach(f => hash.update(f).update(readFileSync(join(outDir, f))));
      const sw = join(outDir, 'sw.js');
      writeFileSync(sw, readFileSync(sw, 'utf8')
        .replace('__BUILD__', hash.digest('hex').slice(0, 10))
        .replace("['__ASSETS__']", JSON.stringify(list)));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [swManifest()],
  build: {
    chunkSizeWarningLimit: 2000,
    // three.js in its own chunk: cached across game updates and parsed in parallel with the game code
    rollupOptions: { output: { manualChunks: id => (id.includes('node_modules/three/') ? 'three' : undefined) } },
  },
});
