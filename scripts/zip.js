// Packs dist/ into starforge-web.zip with index.html at the root (for itch.io HTML uploads).
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { zipSync } from 'fflate';

const root = new URL('..', import.meta.url).pathname, dist = join(root, 'dist');
if (!existsSync(join(dist, 'index.html'))) { console.error('dist/index.html missing: run npm run build first'); process.exit(1); }
const files = {};
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files[relative(dist, p).split(sep).join('/')] = readFileSync(p);
  }
})(dist);
writeFileSync(join(root, 'starforge-web.zip'), zipSync(files, { level: 9 }));
console.log(`starforge-web.zip: ${Object.keys(files).length} files`);
