// Creates the key pair that signs push notifications (VAPID).
// - The public key is written into push-config.js (it is public).
// - The private key is written to push-server/vapid-private.jwk.json, which git ignores.
//   Upload it to Cloudflare as a secret, then keep a copy somewhere safe.
// Run: node scripts/make-vapid-keys.mjs   (add --force to replace existing keys)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const privatePath = path.join(root, 'push-server', 'vapid-private.jwk.json');
const configPath = path.join(root, 'push-config.js');
if (fs.existsSync(privatePath) && !process.argv.includes('--force')) {
  console.log(`Keys already exist (${privatePath}). Use --force to replace them; every phone will then re-register.`);
  process.exit(0);
}
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
const publicKey = Buffer.from(raw).toString('base64url');
fs.writeFileSync(privatePath, JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }));
const config = fs.readFileSync(configPath, 'utf8').replace(/vapidPublicKey: '[^']*'/, `vapidPublicKey: '${publicKey}'`);
fs.writeFileSync(configPath, config);
console.log('Public key (now in push-config.js):', publicKey);
console.log('Private key saved to:', privatePath);
