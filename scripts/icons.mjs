// Renders the app icons in public/icons/ from one SVG, using the Playwright Chromium.
// Run after changing the artwork: node scripts/icons.mjs  (needs Playwright installed)
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

// A swept-wing ship over a nebula glow, with the thrusters lit. `pad` shrinks the art for maskable icons.
const svg = pad => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs>
 <radialGradient id="neb" cx="30%" cy="25%" r="85%"><stop offset="0" stop-color="#6a3d9a"/><stop offset=".45" stop-color="#1d2350"/><stop offset="1" stop-color="#070a16"/></radialGradient>
 <radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#bff0ff"/><stop offset=".4" stop-color="#7fd8ff" stop-opacity=".8"/><stop offset="1" stop-color="#7fd8ff" stop-opacity="0"/></radialGradient>
 <linearGradient id="hull" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f8ff"/><stop offset="1" stop-color="#a9b8d6"/></linearGradient>
</defs>
<rect width="512" height="512" fill="url(#neb)"/>
<g fill="#fff" opacity=".8"><circle cx="70" cy="90" r="2.5"/><circle cx="430" cy="70" r="2"/><circle cx="400" cy="160" r="1.5"/><circle cx="110" cy="400" r="2"/><circle cx="460" cy="420" r="2.5"/><circle cx="250" cy="60" r="1.5"/><circle cx="40" cy="260" r="1.5"/></g>
<g transform="translate(256 256) scale(${1 - pad}) translate(-256 -256)">
 <path d="M256 92 L300 250 L452 330 L452 356 L300 330 L286 392 L226 392 L212 330 L60 356 L60 330 L212 250 Z" fill="url(#hull)" stroke="#0b1024" stroke-width="6" stroke-linejoin="round"/>
 <path d="M256 140 L278 250 L234 250 Z" fill="#2a6f9a" stroke="#0b1024" stroke-width="4" stroke-linejoin="round"/>
 <path d="M452 330 L452 356 L392 346 L392 318 Z M60 330 L60 356 L120 346 L120 318 Z" fill="#ff5d73"/>
 <circle cx="238" cy="408" r="34" fill="url(#glow)"/><circle cx="274" cy="408" r="34" fill="url(#glow)"/>
 <rect x="226" y="386" width="24" height="12" rx="3" fill="#dff7ff"/><rect x="262" y="386" width="24" height="12" rx="3" fill="#dff7ff"/>
</g></svg>`;

const out = [
  ['icon-180.png', 180, 0.08],          // apple-touch-icon (iOS rounds the corners itself)
  ['icon-192.png', 192, 0.08],
  ['icon-512.png', 512, 0.08],
  ['icon-maskable-512.png', 512, 0.24], // art kept inside the maskable safe circle
];
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size, pad] of out) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg(pad)}`);
  writeFileSync(new URL(`../public/icons/${name}`, import.meta.url), await p.screenshot({ type: 'png' }));
}
writeFileSync(new URL('../public/icons/icon.svg', import.meta.url), svg(0.08));
await b.close();
console.log('icons written to public/icons/');
