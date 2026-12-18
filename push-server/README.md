# Reminder push server (free)

This small server makes reminders pop up on the phone even when Manifest & Bloom is closed. It runs on **Cloudflare Workers' free plan**, which needs no card and no subscription.

## How it works

1. When someone allows notifications, the app sends this server three things:
   - an anonymous push address, created by their browser
   - their time zone
   - their reminder times, for example `09:00`, `11:11` and `15:33`
2. Every minute, the server sends an **empty** signal to each phone whose reminder time it is.
3. The app's service worker on the phone wakes up. It builds the message from the settings saved on the phone ("Hi Seetha, it's your journaling time ✨", or today's 11:11 affirmation) and shows the notification.

Names, reminder wording and journal entries never reach the server.

## One-time setup (about 15 minutes)

Run these commands in **PowerShell** from the `push-server` folder:

```powershell
cd push-server
```

### 1. Create a free Cloudflare account and sign in

Go to https://dash.cloudflare.com/sign-up and create a free account. Then sign in from the terminal:

```powershell
npx wrangler@4 login
```

A browser window opens. Click **Allow**. The first run downloads the Wrangler tool, which takes a few minutes.

### 2. Create the database

```powershell
npx wrangler@4 d1 create manifest-bloom-push
```

The command prints a `database_id` (a long ID with dashes). Open `wrangler.toml` and replace `PASTE_DATABASE_ID_HERE` with that ID. Then create the tables:

```powershell
npx wrangler@4 d1 execute manifest-bloom-push --remote --file=schema.sql
```

### 3. Upload the private signing key

`vapid-private.jwk.json` was created by `node scripts/make-vapid-keys.mjs`. Git never uploads it.

```powershell
Get-Content .\vapid-private.jwk.json -Raw | npx wrangler@4 secret put VAPID_PRIVATE_JWK
```

If Wrangler asks whether to create the worker, answer **yes**.

### 4. Deploy

```powershell
npx wrangler@4 deploy
```

The command prints your server's address, for example `https://manifest-bloom-push.yourname.workers.dev`. Open it in a browser: it should say **Manifest & Bloom reminders are running.**

### 5. Connect the app

In `push-config.js`, at the root of the repository, set `serverUrl` to that address:

```js
serverUrl: 'https://manifest-bloom-push.yourname.workers.dev',
```

Then commit and push the website. Open the app on your phone and allow notifications. On the **Reminders & alarms** page, the status should say that reminders pop up even when the app is closed.

## Checking that it works

- `npx wrangler@4 tail` shows the server's logs live. Every minute you'll see a scheduled run.
- To see how many devices are registered:
  ```powershell
  npx wrangler@4 d1 execute manifest-bloom-push --remote --command "SELECT COUNT(*) FROM subscriptions"
  ```

## When you have many users

The free plan lets one run send 40 notifications. Above that, one run hands the rest to extra runs of the same worker. To turn this on after the first deploy:

1. In `wrangler.toml`, remove the `#` from the three `[[services]]` lines.
2. Run `npx wrangler@4 deploy` again.

The free plan allows 100,000 requests a day. That's about 1,400 a day for the every-minute timer, plus about one per device per day.

## Keep the private key safe

Back up `vapid-private.jwk.json` the same way as the Play signing key. If it's lost or leaked:

1. Run `node scripts/make-vapid-keys.mjs --force` from the repository root.
2. Repeat step 3, then push the website.

Every phone re-registers by itself the next time the app opens.
