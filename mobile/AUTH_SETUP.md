# Firebase and Google sign-in setup (Android)

The app now has a fully local guest path. This source imports native Firebase and Credential Manager modules, so install the development APK even for guest-only testing; Expo Go cannot load these native modules. Google sign-in becomes available after configuring your Firebase project.

## Android package identity

The Firebase-enabled app in `mobile/` is configured as `com.manifestandbloom.app`. The separate legacy project in `native-app/` uses `com.manifestly.bloom`; these are different Android applications. The current ignored `mobile/google-services.json` belongs to Firebase project `manifest-and-bloom` but registers `com.manifestly.bloom`, so it does not match `mobile/` and the configuration guard disables Firebase sign-in for that build. Register `com.manifestandbloom.app` as an Android app in the same Firebase project, download its matching `google-services.json`, and replace the local ignored file before building `mobile/`.

Do not change the package name casually. Android and Google sign-in identify the app by this package plus signing-certificate fingerprints. A package change requires a matching Firebase Android app/config and OAuth setup; on Google Play it creates a different app identity and prevents updates to an existing listing. The legacy `native-app/` package is not an alias for the Firebase-enabled `mobile/` app.
## 1. Create the Firebase project

1. In Firebase Console, create or select a project.
2. Add an Android app with package name `com.manifestandbloom.app`.
3. Create/select the EAS Android development keystore, then add its SHA-1 certificate fingerprint to the Firebase app. If you later publish from Play, add the Play App Signing SHA-1 too. EAS Android credentials list the build keystore fingerprints.
4. Enable **Authentication → Sign-in method → Google**.
5. Create the default Cloud Firestore database.
6. Download the Android `google-services.json` file and put it at `mobile/google-services.json`. It is ignored by Git. Do not add a service-account JSON or private key to this app.

The Android config file contains public project identifiers, but keep it out of this repository so builds only use your project configuration. For EAS cloud builds, add it as a file environment variable named `GOOGLE_SERVICES_JSON`; `mobile/app.config.js` reads the file path supplied by EAS. An optional Web OAuth client ID can be set as `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` in `mobile/.env` for local builds or the EAS environment. It is a public OAuth client ID, never a client secret. When omitted, the Nitro Google Sign-In plugin detects it from the Firebase config.

## 2. Deploy the private backend

From the repository root, install Firebase CLI if needed, authenticate and select your Firebase project:

```powershell
npm.cmd install --global firebase-tools
firebase.cmd login
firebase.cmd use --add
```

Then deploy the owner-only Firestore rules and callable functions:

```powershell
cd functions
npm.cmd install
cd ..
firebase.cmd deploy --only firestore:rules,functions
```

The rules deny all unspecified paths. Clients can read only their own account and progress. Game sessions, points and flower unlock records are written by the server function; the client cannot set rewards. `syncGameSession` is idempotent and caps server-awarded points at 100 per UTC day. Account deletion uses `deleteMyAccount` to recursively remove a user's Firestore tree before deleting its Firebase Auth user.

## 3. Install and build the Android development APK

In PowerShell, from `mobile`:

```powershell
npm.cmd install
npx.cmd expo install --fix
npx.cmd expo-doctor
npm.cmd install --global eas-cli
eas.cmd login
npx.cmd eas-cli build:configure
eas.cmd build --platform android --profile development
```

Install the generated APK on the Android phone. Start Metro from `mobile` with `npx.cmd expo start --dev-client --lan`, then open the Manifest & Bloom development app. This replaces Expo Go for this app because the native Firebase and Credential Manager modules must be compiled into the APK. A standalone internal APK can later be built with `npm.cmd run build:preview` after the workflows have been verified.

## What syncs

- Signing in does not upload journal data. Connecting a guest account first displays a migration summary. After confirmation, completed game session summaries and flower-only Gratitude Garden progress from unassigned local records are associated with that Firebase UID and queued for sync. Garden prompt answers are never sent. Records already assigned to another UID are not re-assigned.
- Online sync uploads idempotent game sessions and reads back server-validated points, flower collection and up to the latest 500 game sessions. Game challenge reflections, garden notes, routine details, mood check-ins, Bloom Journey answers and vision-board photos stay local.
- Local points and rewards continue to work offline. Server points are independently validated, so local and server totals can differ; server points have a daily cap.
- Private journal backup is off by default. Profile asks for consent before uploading supported journal, gratitude, goals and practical goal plans. It excludes images and file paths, and must be manually run again after later edits. If a cloud record with the same ID has different content, sync stops for that record rather than silently overwriting it.
- Signing out retains SQLite records and account-specific queue ownership. Deleting the Google account deletes cloud documents but leaves local app data on the phone. Use Settings → export before clearing or uninstalling.

## Current verification limits

There is no Firebase project configuration in the workspace, no Android OAuth SHA-1 registered, and no installed `mobile/node_modules` or Firebase emulator. Guest onboarding, native sign-in, Firestore rules, callable idempotency, cloud backup and account deletion therefore cannot be end-to-end verified here. Do not treat Google sign-in or cloud sync as live until the project setup and Android device checks above pass.
