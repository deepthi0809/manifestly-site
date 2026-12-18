// Renders the website/PWA icons with the same drawing code and colours as the Android app icon
// (scripts/app-icon-art.cjs, originally the Android app's icon script), so the brand mark stays identical. Run: node scripts/make-web-icons.cjs
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'app-icon-art.cjs'), 'utf8');
const library = source.split("fs.mkdirSync('assets'")[0]; // drawing helpers only, without the app's own writes
const render = new Function('require', `${library}\nreturn render;`)(require);
const out = path.join(__dirname, '..', 'icons');
fs.mkdirSync(out, { recursive: true });
for (const size of [192, 512]) render(path.join(out, `icon-${size}.png`), size, [81, 67, 63, 255], [255, 253, 248, 255], true);
// The mark sits inside the central 80% safe zone, so the same art is valid as a maskable icon.
render(path.join(out, 'icon-maskable-512.png'), 512, [81, 67, 63, 255], [255, 253, 248, 255], true);
console.log('Wrote icons/icon-192.png, icons/icon-512.png and icons/icon-maskable-512.png');
