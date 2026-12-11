# Manifest & Bloom

The original static web application remains in the repository root. The native Android app is a separate JavaScript/Expo Router project in `mobile/`.

## Bloom Play in the browser app

Open the existing browser app and choose **BLOOM PLAY** from the Explore sidebar, the Home feature card, or Home quick access. Its game history, garden entries, completed daily challenge, focus sessions and points are stored separately under `manifestly-bloom-play-v1`; the app's existing `manifestly-v2` journal key is left intact. The PWA cache was versioned to include `bloom-play.js`.

## Firebase on the website

The root website now uses the modular Firebase Web SDK from Google's CDN (13.4.0) in `firebase-web.js`. The Firebase Web configuration contains public client identifiers only; it does not contain service-account credentials. The native Expo app remains separate and continues to use `mobile/google-services.json` plus native Firebase modules.

Before deploying the website integration:

1. In Firebase Console → Authentication → Settings, add the deployed website domain under **Authorized domains**. Google sign-in must be enabled for the same Firebase project.
2. From the repository root, run `firebase login`, then `firebase use --add` and select project `manifest-and-bloom`. Deploy the repository's Firestore rules and callable functions with `firebase deploy --only firestore:rules,functions`. The callable functions award Bloom Play points and achievements on the server; the browser client cannot write reward records directly.
3. Serve the website from HTTPS (or localhost during development), not by opening `index.html` as a `file://` URL. Modular Firebase imports need a web server and Google popups need an authorized origin.
4. Open Profile and choose **Continue as guest** to save a display name locally, or **Continue with Google**. Signing in does not move or replace the website's `manifestly-v2` or `manifestly-bloom-play-v1` data. Existing Bloom Play history is associated only after the user explicitly chooses **Associate existing Bloom Play progress** and confirms.
5. New completed Bloom Play sessions sync for signed-in users through idempotent callable functions. Offline progress is retained in the separate `manifestly-web-cloud-outbox-v1` queue and retried when online or through the Profile retry button. Local game data remains available after sign-out.
6. Journal and personal content stay local unless the signed-in user explicitly enables **Private journal cloud backup** and then separately clicks **Back up my journal now**. Backups are append-only content-addressed records; repeat backups skip identical data, image data is excluded, and conflicts never overwrite a cloud record. The **Restore backup to this device** action merges missing items only and does not replace local items. Revoking consent stops future upload; it does not delete an already uploaded cloud copy.

The Firestore rules scope reads to the authenticated user's own `/users/{uid}` tree, allow private-backup creation only when the account's `cloudBackupEnabled` flag is true, and deny direct client writes to Bloom Play reward collections. This Firebase project also has native Android configuration described in [mobile/AUTH_SETUP.md](mobile/AUTH_SETUP.md); this web integration does not modify that app or its configuration.

## Run on Android

The current native source includes Firebase and Credential Manager modules, so it must run in a development APK instead of Expo Go. Follow [mobile/AUTH_SETUP.md](mobile/AUTH_SETUP.md) to configure Firebase and build/install the Android development APK.

Build and install the development APK by following `mobile/AUTH_SETUP.md`. The standalone preview APK should be built only after Google sign-in, guest mode, sync and account deletion have passed the device checks; this workspace has not produced an APK.

## Data transfer from the web app

In the website, open **Settings → Export my journal** and save the JSON file. In the Android app, open **Explore → Settings & backups → Import a JSON backup**, then select that file. Import validates the file, preserves supported fields and dates, stores imported vision-board data images as app-local files, skips exact duplicate backups, and keeps existing conflicting entries without overwriting them. The app reports added and skipped item counts.

The native app stores structured records in SQLite and uses AsyncStorage for the last selected tab. Journal data is local and is not encrypted. Export backups before uninstalling or changing devices; uninstalling or losing the device can remove local data. Music links open Spotify or YouTube Music and require internet access.

The current signature-feature work adds version 2 SQLite tables for mood check-ins, resumable Bloom Journey sessions, goal plans, and routine preferences. On Home, open **The Bloom Journey** to choose 2, 5, 10, or 15 minutes, save progress at each of six stages, skip stages, and return to them later. Dream goals have linked practical plans; Daily routine can be paused or shortened, and its weekly/monthly summary counts days with a checked task without using streaks.

Bloom Play adds an Explore and Home entry point with eight interactive mini-games, an optional local daily challenge, Bloom Points, permanent flower collectibles, and the Gratitude Garden. Version 3 SQLite tables keep game history and scores, preferences, collection unlocks, and saved garden notes on-device. No points or flowers are removed for inactivity. Game preference and reward data are also included in local JSON backups.

## Signature-feature device checks

After dependencies install and the app opens on Android, check the following before treating this release as verified:

- Start a 2-minute Bloom Journey, enter a mood, save for later, close/reopen the app, and confirm the same stage and answer return.
- Skip a journey stage, visit another stage, then return to the skipped stage and confirm its answer is available. Finish once and verify it appears as completed.
- Add a dream goal, open **Build a practical plan**, save all plan fields, leave the screen, and reopen it. Edit an existing goal's plan too.
- In Daily routine, choose a shorter pace, check a task, pause and resume, and confirm weekly/monthly day counts update without a streak or missed-day warning.
- Reopen the app and confirm routine preferences and the goal plan remain saved.

These Android interaction checks have not been run in this environment. JavaScript/config static validation passed, but runtime and device validation are still required.

## Bloom Play device checks

- Open Bloom Play from both Home and Explore. Confirm all eight games appear under the four categories and each opens its instruction/start screen.
- Complete a memory round at each difficulty, check matching, move/time, restart and the saved best score; close and reopen the app to confirm history remains.
- Play through Thought Flip and Dream Match, test right and other choices, explanations, round completion, replay and exit navigation.
- Save two Gratitude Garden prompts, open the personal garden and verify the notes and flowers remain after restart.
- Run Focus Sprint at 60 seconds, 2 minutes and 5 minutes; pause, resume and cancel, then complete one task and choose both completion responses.
- Solve each Affirmation Scramble level using tiles, hint, clear, check and replay. Complete a five-choice Would You Rather round and verify its playful recap. In Calm Corner, pause/resume breathing, pop bubbles, find colour pairs and finish without a timer or score.
- Complete today's selected challenge twice through navigation; verify the bonus is awarded once, then confirm another date presents a new challenge without removing prior rewards.
- Earn points across games, verify flowers unlock at their thresholds, inspect collection history, export/import a backup and reopen the app to verify persistence.

The test environment has no `mobile/node_modules` installation or connected Android runtime. Bloom Play received JavaScript parse/import checks, a catalogue check for eight distinct games and four categories, and in-memory SQLite migration/reward/garden checks. Interactive Android play, Metro runtime and restart checks are still required before calling the games device-verified.

## Audit and status

See [MIGRATION_REPORT.md](MIGRATION_REPORT.md) for the existing web screens, data shape, design, gaps and migration plan. The native app has Expo Router tabs, local SQLite storage, additive JSON restore/export, image selection, curated music links and EAS preview configuration. Dependency installation and Android-device testing are still required; do not treat the app as device-verified until navigation, storage, import/export, notification permission and a restart have been checked on Android.
