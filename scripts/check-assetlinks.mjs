// Checks that the live Digital Asset Links file lets the Play Store app open without a browser bar.
// Usage: node scripts/check-assetlinks.mjs [packageName] [expectedSha256 ...]
const host = 'https://deepthi0809.github.io';
const [packageName = 'com.manifestly.bloom', ...expected] = process.argv.slice(2);
const url = `${host}/.well-known/assetlinks.json`;
const fingerprint = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
let ok = true;
const fail = message => { ok = false; console.log(`FAIL  ${message}`); };
const pass = message => console.log(`PASS  ${message}`);

const response = await fetch(url, { redirect: 'manual' }).catch(error => ({ error }));
if (response.error) fail(`could not reach ${url}: ${response.error.message}`);
else if (response.status !== 200) fail(`${url} returned HTTP ${response.status} (must be 200, no redirects). Create the deepthi0809.github.io repository with twa/root-site/ inside it.`);
else {
  pass(`${url} is reachable`);
  if (!/json/.test(response.headers.get('content-type') || '')) fail(`content type is ${response.headers.get('content-type')} (should be application/json)`);
  let statements = null;
  try { statements = JSON.parse(await response.text()); pass('file is valid JSON'); } catch { fail('file is not valid JSON'); }
  const entry = Array.isArray(statements) && statements.find(s => s?.target?.package_name === packageName);
  if (!entry) fail(`no entry for package ${packageName}`);
  else {
    pass(`entry found for ${packageName}`);
    if (!entry.relation?.includes('delegate_permission/common.handle_all_urls')) fail('relation must include delegate_permission/common.handle_all_urls');
    const prints = entry.target.sha256_cert_fingerprints || [];
    const bad = prints.filter(p => !fingerprint.test(p));
    if (!prints.length) fail('no sha256_cert_fingerprints');
    if (bad.length) fail(`not valid SHA-256 fingerprints (placeholders?): ${bad.join(', ')}`);
    else pass(`${prints.length} fingerprint(s) look valid`);
    for (const want of expected) (prints.includes(want.toUpperCase()) ? pass : fail)(`fingerprint ${want} ${prints.includes(want.toUpperCase()) ? 'present' : 'missing'}`);
  }
}
console.log(ok ? '\nAsset links are ready.' : '\nFix the items above before uploading to Google Play.');
process.exitCode = ok ? 0 : 1;
