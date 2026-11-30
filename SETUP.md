# Manifest & Bloom — Stage 1 web prototype

This workspace currently contains a responsive browser application, not an Expo / React Native project. Stage 1 here updates the product identity, primary navigation, welcome dashboard, and local-only messaging. It does not deliver an installable Android application or SQLite persistence.

## Run the prototype

Node.js and npm are available, but this static prototype has no package dependencies. Open the folder in VS Code and use Live Server, or run any local static file server. Open `index.html` from the server URL. Browser storage and service workers need a local server for consistent behavior.

## Current prototype behavior

- Main sections: Home, Journal, Manifest, Affirmations, Profile.
- Additional existing browser sections: Vision board, Gratitude, Goals, Routine, Calendar, Universe Corner, and Settings.
- Entries are saved to this browser's local storage and remain on this device/browser profile.
- Use Settings to export a JSON backup or delete locally saved data.
- Browser local storage is not encrypted. Clearing browser data may remove entries. Export a backup before clearing it.
- The app has no login, backend, analytics, or cloud sync.

## Native Android app remains future work

The requested production direction is Expo with JavaScript, Expo Router, SQLite and offline local persistence. This workspace has not yet been migrated to Expo and does not include native Android builds, SQLite, notifications, biometrics, or EAS configuration. Continue with that migration before treating this as a mobile release.
