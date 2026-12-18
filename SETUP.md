# Manifest & Bloom — setup

Manifest & Bloom is one progressive web app (PWA). The same code runs:

- **on the web** at <https://deepthi0809.github.io/manifestly-site/> (GitHub Pages, repository root), and
- **on Android through Google Play**, packaged by [PWABuilder](https://www.pwabuilder.com) as a Trusted Web Activity (package `com.manifestly.bloom`). See [twa/README.md](twa/README.md).

There is no build step. The files in this folder are the app.

The earlier Expo / React Native app was retired on 17 December 2026. A copy of its source is kept outside this repository at `..\expo-app-backup-2026-12-17\`, and its tracked files remain in git history.

## Run locally (Windows PowerShell)

```powershell
cd C:\Users\Lenovo\Downloads\Manifestly-Celestial-Website\manifestly-site
npm run serve        # http://localhost:4173 (this computer only)
npm test             # unit tests: shared logic and Cloud Functions
node tests/e2e/web-features.e2e.mjs   # real-browser tests (needs Chrome or Edge)
```

Always open the site through a web server, never as a `file://` URL. Firebase modules and Google sign-in need an HTTP(S) origin, and `localhost` is authorized in Firebase by default.

## Project layout

| Path | Purpose |
|---|---|
| `index.html`, `style.css`, `app.js` | App shell, design system and main screens |
| `growth.js` | Mood & Reflection, Growth Insights, Monthly Bloom Report, Gentle Reminders, journal import, deep links (`#mood`) |
| `media-store.js` | Vision-board images in IndexedDB (localStorage holds only small references) |
| `bloom-play.js` | Bloom Play games |
| `firebase-boot.js`, `firebase-web.js` | Firebase Auth (email/password, Google), profile, Bloom Play sync, private backup, account deletion |
| `lib/profileName.js`, `lib/bloomInsights.js` | Shared, dependency-free logic (also unit-tested) |
| `sw.js`, `manifest.json`, `icons/`, `screenshots/` | Offline support and install / Play Store metadata |
| `privacy.html`, `delete-account.html`, `legal.css` | Public privacy policy and account-deletion page (required by Google Play) |
| `firestore.rules`, `functions/` | Firebase security rules and Cloud Functions |
| `twa/` | PWABuilder settings and the files for the `deepthi0809.github.io` root repository |
| `scripts/` | Local server, icon and screenshot generators, asset-links checker |
| `tests/` | Unit tests and real-browser tests |

## Where data lives

- **On the device** (browser storage for this site): journal (`manifestly-v2`), Bloom Play (`manifestly-bloom-play-v1`), the profile name (`manifestly-web-profile-v1`), and vision-board images (IndexedDB `manifestly-media`). The app asks the browser to keep this storage persistent. In the Play Store app, this is Chrome's storage for the site, so clearing Chrome's site data removes it. Users should export a backup from Settings before changing phones.
- **In Firebase** (only with an account): the profile at `users/{uid}`, server-validated Bloom Play progress, and, only after explicit opt-in, a private backup without images.

## Firebase

1. Firebase Console → Authentication → Sign-in method: enable **Email/Password** and **Google**.
2. Authentication → Settings → Authorized domains: `deepthi0809.github.io` (and `localhost` for development).
3. Deploy rules and functions. **Deploy the rules before publishing the website**, because the site writes an `authProvider` field that older rules reject:

```powershell
npm install -g firebase-tools
firebase login
firebase use manifest-and-bloom
firebase deploy --only firestore:rules
cd functions; npm install; cd ..
firebase deploy --only functions
```

The rules let each user read only their own `users/{uid}` tree, validate the profile (name rules, email matching the sign-in token, `authProvider` matching `accountType`), allow private-backup writes only after consent, and block direct client writes to rewards. The Cloud Functions award Bloom Play points (capped at 100 points and 200 synced sessions per day) and delete accounts after a sign-in within the last 5 minutes.

See [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) for the full release order.
