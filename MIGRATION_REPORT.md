> **Superseded (17 December 2026).** This report documents the earlier plan to build a separate Expo app in `mobile/`. That app has been retired: Android now uses the website itself, packaged with PWABuilder. See [SETUP.md](SETUP.md). Kept for history only.

# Manifest & Bloom migration audit

## Scope and preservation

The repository contains the original static website (`index.html`, `style.css`, `app.js`, `manifest.json`, `sw.js`, and `SETUP.md`). Those files remain the reference implementation and will stay runnable. The original uses no image/font assets; Google Fonts are loaded remotely. A separate `mobile/` directory is the target for the native application.

## Existing screens and navigation

The web app has 12 sections reachable through the sidebar and Home quick links: Home, Scripting Journal, 369 Manifest, Affirmations, Profile, Vision Board, Gratitude, Dream Goals, Daily Routine, Calendar, Universe Corner, and Settings.

Home shows a welcome hero, entry/affirmation/goal counts, a daily reminder, an editable daily intention, quick links, and recent scripts. The journal has search, date-sorted entries, CRUD, and JSON download. Gratitude has title, required gratitude text, optional reflection, history, CRUD, and custom inline validation. The 369 view stores an affirmation and 3/6/9 dated writing lines. Affirmations include nine seeded suggestions, custom CRUD, and practice-today checks. Vision Board stores title/statement and image URL or uploaded image, caption, and category. Goals have title, description/next step, category, target date, priority, status, and 0–100 progress. Routine checkboxes are keyed by date. Calendar aggregates journal/gratitude dates and 369 activity with monthly counts. Universe Corner contains daily rotating inspiration and a non-predictive moon reflection. Profile summarizes personal activity and privacy. Settings exports JSON and confirms deletion of local data.

## Data and persistence

The web storage key is `manifestly-v2`, with fallback migration from `manifestly-v1`. Its top-level shape is `scripts[]`, `affirmations[]`, `gratitude[]`, `goals[]`, `vision[]`, `boards[]`, `routines{}`, `checks{}`, `method{date,text,morning[],afternoon[],night[]}`, and `intention`. Entries are plain objects with dates and feature-specific fields. Website images can be base64 data URLs, which must be converted to app-local files during native import.

## Design audit

The current CSS uses a celestial plum, ivory and muted-gold palette (theme overrides the original blush variables), rounded paper cards, serif display headings, and sans-serif body copy. It loads Playfair Display and DM Sans from Google Fonts at runtime. The native design will retain the celestial palette and hierarchy, use Android system serif/sans families offline, and adapt the sidebar to five bottom tabs plus an Explore hub.

## Known gaps and migration plan

The first native prototype was a single TypeScript/AsyncStorage screen tree. It does not satisfy the requested JavaScript, Expo Router, SQLite, import workflow, bottom-tab information architecture, local image-file persistence, music links, or full data model. Native export used a share payload; there was no import. The prior Expo Go error was SDK 58 on-device versus SDK 54 in the initial project. The target project is now `mobile/`; align dependency versions to the current SDK before starting it.

1. Add Expo Router, app identity, theme, and five native tabs.
2. Add SQLite schema and data access, preserving the web JSON shape at import/export boundaries.
3. Recreate all sections and CRUD forms in native components; persist vision images as app-local files.
4. Add validated, additive JSON import with duplicate-import records and a user-visible summary.
5. Add curated external music links, favorites, and recent history.
6. Configure notifications, image/file access, EAS internal APK, and document device validation. Do not call an APK complete until EAS returns a successful build.

## Validation status

The audit and initial native architecture are implemented in `mobile/`: JavaScript Expo Router, five tabs, SQLite tables and access functions, AsyncStorage tab restoration, CRUD flows, native image selection and file persistence, validated additive JSON import/export, music links/favorites/recents, optional local reminders, app identity, icon/splash assets, and EAS APK profile. The original web app remains in the repository root. Its shared edit-dialog submission bug was also corrected in `app.js`.

The signature-feature pass adds schema migration v2 (`moods`, resumable `journey_sessions`, `goal_plans`, and `routine_preferences`), on-device mood/session/plan persistence, gentle pause and duration choices, and a six-stage Bloom Journey entry point on Home. Existing goals are given a default linked plan when loaded and can open the plan editor; plan fields include the dream, why, current situation, resources, milestones, monthly objective, weekly action, daily action, and reflection. Weekly and monthly routine activity is counted as distinct practiced days, without streaks or missed-day scoring.

The Bloom Play pass adds a Home/Explore entry point (without another bottom tab), eight playable games in four categories, optional deterministic daily challenges, local points and collectible flower thresholds, a persistent Gratitude Garden, game history and high scores, and saved difficulty/focus preferences. Version 3 adds `bloom_game_history`, `bloom_play_state`, `bloom_flowers`, and `bloom_garden_entries`; backup snapshots include Bloom Play records. Rewards are cosmetic, and missed days never remove progress.

The native JavaScript files parse and their relative imports resolve. Bloom Play's catalogue has eight unique game IDs across four categories. The v3 SQLite DDL was exercised in-memory, including garden insertion and a daily reward check that confirmed the bonus is granted once. `git diff --check` passes. The package registry did not complete installation from this execution environment, so `mobile/` has no generated dependency lockfile. Expo Doctor, Metro bundling, interactive game play, Android-device workflows, restart persistence, import/export round trips, permissions, and EAS APK build remain unverified. Do not treat this as a device-tested or completed APK release until those steps pass.
