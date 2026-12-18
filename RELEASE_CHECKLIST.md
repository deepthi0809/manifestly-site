# Manifest & Bloom: release checklist

This is for whoever ships the website and its Android app. The Android app is a Trusted Web Activity built with PWABuilder: it opens the live website full screen, so publishing the website also updates the app. Commands are for Windows PowerShell and are run from the repository root. Full packaging details are in [twa/README.md](twa/README.md).

## 0. Before anything is pushed or deployed

- [ ] Run the tests:
  - `npm test` runs the unit tests for the shared logic and the Cloud Functions.
  - `node tests/e2e/web-features.e2e.mjs` runs the website tests in a real browser and needs Chrome or Edge.
- [ ] Replace the two `[add your support email before publishing]` placeholders, in `privacy.html` and `delete-account.html`.
- [ ] Commit the work.

## 1. Firebase (deploy before the website)

The website now writes an `authProvider` field to each profile. The rules that are currently deployed reject unknown fields, so **deploy the rules before pushing the website**, or new sign-ups will fail to save their profile.

```powershell
npm install -g firebase-tools
firebase login
firebase use manifest-and-bloom
firebase deploy --only firestore:rules
```

That's all the free Spark plan needs. Account deletion runs in the browser, and Bloom Play progress stays on the device.

Optional, and only on the paid Blaze plan: turn on Bloom Play cloud sync and server-side deletion. Run the commands below, then set `CLOUD_FUNCTIONS_ENABLED = true` in `firebase-web.js` and push.

```powershell
cd functions; npm install; cd ..
firebase deploy --only functions
```

Testing the rules locally first, with `firebase emulators:start --only auth,firestore,functions`, is optional but recommended. The emulator needs Java 17 or later.

Firebase Console:
- [ ] Authentication → Sign-in method: **Email/Password** and **Google** are enabled.
- [ ] Authentication → Settings → Authorized domains includes `deepthi0809.github.io`. The app runs on this domain, so Google sign-in works inside the Android app with no SHA-1 or `google-services.json`.
- [ ] Recommended: set a budget alert in Google Cloud Billing.

## 1b. Reminder push server (free, one time)

This makes reminders pop up when the app is closed. Follow [push-server/README.md](push-server/README.md): create a free Cloudflare account, create the database, upload the key, deploy, then put the server address into `push-config.js`. Until you do, reminders still work while the app is open.

## 2. Website (GitHub Pages)

- [ ] Push `main`, but only after the rules are deployed.
- [ ] Open https://deepthi0809.github.io/manifestly-site/ and hard-refresh once (Ctrl+F5). The service worker is network-first, so later updates arrive by themselves.
- [ ] Check that `privacy.html`, `delete-account.html`, `manifest.json` and `icons/icon-512.png` load publicly.

## 3. Android package (PWABuilder)

- [ ] Go to https://www.pwabuilder.com, enter the site URL, then choose Package for stores → Android, with the settings in `twa/README.md`. The package ID must be `com.manifestly.bloom`.
- [ ] Choose to create a new signing key. Store the downloaded `.keystore` file and its passwords outside the repository, with a backup. Without them, no later update can be published.
- [ ] Note the SHA-256 fingerprint of the upload key. After the first upload to Play, also note the **app signing** SHA-256 from Play Console → Test and release → App integrity.

## 4. Digital Asset Links (removes the browser address bar)

- [ ] Create the public GitHub repository `deepthi0809.github.io` and enable Pages on its `main` branch.
- [ ] Copy the contents of `twa/root-site/` into it, including `.nojekyll` and `.well-known/`.
- [ ] Put both SHA-256 fingerprints (the upload key and Play app signing) into `.well-known/assetlinks.json`, then push.
- [ ] Run `node scripts/check-assetlinks.mjs`. It must report PASS.

## 5. Device test pass (internal testing track)

- [ ] On first launch the app opens with no address bar, and the guest name page appears. All modules open, and Mood and Insights show the monthly report.
- [ ] Register with email: the verification email arrives, and Profile shows the preferred name.
- [ ] Log out: the welcome page shows no name. Log back in.
- [ ] Google sign-in, then switch to a second account: names and Bloom Play points do not mix.
- [ ] As a guest, add entries and then create an account: the entries are still there.
- [ ] Vision board: add a photo, then close and reopen the app. The photo is still there.
- [ ] Export a backup and import it again: no duplicates appear.
- [ ] Reminders & alarms: allow notifications, tap **Try a reminder now** (a notification and the alarm appear). Choose alarm music and listen. Tap **Add to my phone calendar** and check the events arrive in the calendar app at the exact time with the app closed.
- [ ] Delete a **disposable** test account, once keeping data and once clearing it. The account cannot sign in again.

## 6. Google Play Console

- [ ] App content → **Privacy policy URL**: `https://deepthi0809.github.io/manifestly-site/privacy.html`
- [ ] App content → **Data deletion**, account deletion URL: `https://deepthi0809.github.io/manifestly-site/delete-account.html`
- [ ] App content → **App access**: give reviewers a test email account. The app also works fully as a guest.
- [ ] **Data safety**, which matches the code as of this release:
  - Collected, only for users who create an account:
    - *Personal info*: email address, user IDs and name, used for account management.
    - *App activity → Other actions*: Bloom Play game summaries, used for app functionality.
    - *Other user-generated content*: journal text, only in an optional backup the user starts.
  - Shared with third parties: **No**.
  - Encrypted in transit: **Yes**.
  - Users can request deletion: **Yes**, in the app and on the web.
  - Not collected: location, contacts, photos and videos (images stay on the device), health data, financial info, analytics and ads.
  - **Device or other IDs: Collected** (all users who allow notifications), for *App functionality*; collection is optional (users choose whether to allow notifications). This is the browser push address used to deliver reminders. It is stored by the reminder server with the time zone and reminder times only.
- [ ] Complete the content rating questionnaire. The target audience is **13+**, with no ads.
- [ ] Store listing:
  - Icon: 512×512, from `icons/icon-512.png`.
  - Feature graphic: 1024×500.
  - Phone screenshots: at least 2, from `screenshots/`.
  - Short and full descriptions. Do not promise that manifestation guarantees outcomes.
- [ ] Upload the `.aab` from PWABuilder to **Internal testing** first, run section 5, then promote it.

## Updating later

- For website changes, just push. The app picks them up on its next launch.
- Repackage in PWABuilder only to change the app name, icon, colours or package settings. Use the **same signing key** and a higher version code.

## Known limitations (by design)

- Reminders pop up when the app is closed through the push server. Alarm music plays only while the app is open; with the app closed, the phone's notification sound is used. Phones with aggressive battery saving can delay notifications by a few minutes.
- Local data lives in Chrome's storage for the site. Clearing Chrome's site data removes it, and uninstalling the app may not. The privacy policy states this.
- The app does not encrypt local data. The privacy policy states this.
- Bloom Play scores are reported by the client. The server caps rewards at 100 points and 200 synced sessions per day, but it cannot verify gameplay.
