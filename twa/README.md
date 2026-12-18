# Publishing Manifest & Bloom to Google Play with PWABuilder

The Play Store app is the website, opened full-screen in Chrome as a Trusted Web Activity (TWA). PWABuilder builds and signs it in the cloud, so you don't need Android Studio.

## Step 1 — Publish the latest website

1. Deploy the Firestore rules first (see [../RELEASE_CHECKLIST.md](../RELEASE_CHECKLIST.md)).
2. Push this repository to `main`. Wait 1–2 minutes, then open <https://deepthi0809.github.io/manifestly-site/> and hard-refresh (Ctrl+Shift+R) once.
3. Check <https://deepthi0809.github.io/manifestly-site/manifest.json>: it should list icons, screenshots and `"id": "/manifestly-site/"`.

## Step 2 — Generate the Android package on PWABuilder

1. Go to <https://www.pwabuilder.com>, enter `https://deepthi0809.github.io/manifestly-site/` and click **Start**.
2. Review the report card. Manifest, service worker and security should all be green. Then click **Package for stores → Android → Generate package**.
3. Choose **Google Play**, then **Options**, and set:

| Setting | Value |
|---|---|
| Package ID | `com.manifestly.bloom` |
| App name | `Manifest & Bloom` |
| Launcher name | `Bloom` (short names are not cut off under the icon) |
| App version / version code | `1.0.0` / `1` (increase the version code for every upload) |
| Host | `deepthi0809.github.io` |
| Start URL | `/manifestly-site/` |
| Theme colour / Navigation bar colour | `#211a35` |
| Background colour | `#f7f4fb` |
| Display mode | Standalone |
| Notification delegation | **On** (reminders and affirmations show as Bloom notifications) |
| Location delegation | Off |
| Google Play billing | Off |
| Fallback behaviour | Custom Tabs |
| Signing key | **Create new** (first time). For later updates, choose **Use mine** and upload the same key. |

4. Click **Download package**. The ZIP contains:
   - `app-release-bundle.aab`: the file you upload to Google Play
   - `app-release-signed.apk`: install this on your phone to test
   - `signing.keystore` and `signing-key-info.txt`: **your upload key and its passwords**
   - `assetlinks.json`: already filled in with your key's SHA-256 fingerprint

> **Keep `signing.keystore` and `signing-key-info.txt` safe and private.** Store copies in two places, such as a password manager and an offline USB drive. Never commit them; `.gitignore` already blocks `twa/*.keystore`. You need the same key for every update.

## Step 3 — Prove you own the website (Digital Asset Links)

Android opens the app without a browser address bar only if `https://deepthi0809.github.io/.well-known/assetlinks.json` lists your app's signing fingerprints. That address is the root of your GitHub Pages domain, and it is served by a separate repository named exactly **`deepthi0809.github.io`**, which doesn't exist yet.

1. On GitHub, create a new **public** repository named `deepthi0809.github.io`.
2. Upload everything inside [`root-site/`](root-site/), keeping the structure:
   - `.nojekyll`: required, or GitHub Pages hides the `.well-known` folder
   - `.well-known/assetlinks.json`
   - `index.html`: sends visitors of `deepthi0809.github.io` to the app
3. In `.well-known/assetlinks.json`, replace the first placeholder with the SHA-256 fingerprint from PWABuilder's `signing-key-info.txt` (or copy their `assetlinks.json` value).
4. After your first upload to Play Console, open **Test and release → App integrity → App signing** and copy the **App signing key certificate SHA-256 fingerprint** into the second placeholder. Google re-signs the app with this key, so both fingerprints are needed.
5. In that repository: **Settings → Pages → Deploy from branch `main` / root**.
6. Verify from this folder:

```powershell
node scripts/check-assetlinks.mjs
```

It must report `Asset links are ready.` Then install the APK and confirm the app opens **without** an address bar.

## Step 4 — Upload to Google Play

Follow section 4 of [../RELEASE_CHECKLIST.md](../RELEASE_CHECKLIST.md): privacy and deletion URLs, data safety, internal testing first.

## Updating the app later

- **Website changes** (features, fixes, text) reach Play users automatically. No new upload is needed, because the app loads the live site.
- Generate a new package only to change the app's icon, name, colours or Android settings. Use the **same signing key** and a **higher version code**.

## Known behaviour of a TWA

- The app needs Chrome (or another browser that supports TWAs) on the phone, which nearly every Android phone has.
- Journal data is stored in that browser's storage for this site. Uninstalling the app does not delete it, but clearing Chrome's site data does. The app requests persistent storage and offers export and import in Settings.
- Google sign-in opens a Google popup in Chrome and returns to the app.
- Reminders appear while the app is open, or through the "Add to my calendar" event. Background push notifications would need Firebase Cloud Messaging (planned as a separate step).
