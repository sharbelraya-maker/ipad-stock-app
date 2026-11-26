// Draws the app icons (PNG) from an SVG. Run once: npm run icons
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

mkdirSync(new URL('../public/icons/', import.meta.url), { recursive: true });

// Box glyph (same as the "Stock" icon in the app), white on blue.
const glyph = (scale) => `
  <g transform="translate(256 256) scale(${scale}) translate(-12 -12)" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 8l-9-5-9 5v8l9 5 9-5V8z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/>
  </g>`;

const svg = ({ radius, scale }) => Buffer.from(`
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f6bf0"/><stop offset="1" stop-color="#1a4fc4"/></linearGradient></defs>
  <rect width="512" height="512" rx="${radius}" fill="url(#g)"/>
  ${glyph(scale)}
</svg>`);

const out = (name) => new URL(`../public/icons/${name}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

await sharp(svg({ radius: 112, scale: 13 })).resize(192).png().toFile(out('icon-192.png'));
await sharp(svg({ radius: 112, scale: 13 })).resize(512).png().toFile(out('icon-512.png'));
await sharp(svg({ radius: 0, scale: 10 })).resize(512).png().toFile(out('icon-maskable-512.png'));
await sharp(svg({ radius: 0, scale: 12 })).resize(180).flatten({ background: '#1f5bd8' }).png().toFile(out('apple-touch-icon.png'));
await sharp(svg({ radius: 112, scale: 13 })).resize(32).png().toFile(out('favicon-32.png'));
console.log('Icons written to public/icons/');
