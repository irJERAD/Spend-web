# Spend — rate purchases, let the app learn

New purchase arrives → you get a notification that stays until you rank it
(regret / neutral / good / investment, plus an independent impulse yes/no).
After enough ratings at enough accuracy, the app classifies confident purchases itself
and only asks about the ones it is unsure of.

Two clients share one backend: a web app (PWA, `public/`) and a native SwiftUI app (`ios/`).

## 1. Deploy the backend (Netlify)
1. `npm install`, then `npm run keys` — prints APP_TOKEN and VAPID keys.
2. Push to a Git repo, create a Netlify site from it. Add env vars:
   `APP_TOKEN`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (mailto:you@example.com),
   `BANKSYNC_WEBHOOK_SECRET` (from step 2).
3. Optional, for the native app: `APNS_KEY` (contents of the .p8), `APNS_KEY_ID`, `APNS_TEAM_ID`,
   `APNS_BUNDLE_ID`, `APNS_ENV` (development or production).

## 2. Connect BankSync
Create a transactions feed with a webhook destination: `https://<your-site>/hooks/banksync`.
Copy its signing secret into `BANKSYNC_WEBHOOK_SECRET`.
Load your history silently: `SITE=https://<your-site> APP_TOKEN=... npm run seed`.

## 3. Web app
Open the site, enter APP_TOKEN. On iPhone: Share → Add to Home Screen, open from the icon, Settings → Turn on notifications (needs iOS 16.4+).
Try locally: `npm run dev` (token `dev`, fake push logged to console).

## 4. iOS app
Needs a paid Apple Developer account for push. `brew install xcodegen && cd ios && xcodegen`, open Spend.xcodeproj,
set your team and bundle id (same as APNS_BUNDLE_ID), run on a real device. Enter server URL and APP_TOKEN.
Lock-screen buttons rate without opening the app. The Swift code was written without a compiler available, so expect a few small fixes on first build.

## Notes
- iOS cannot make a notification undismissable. Instead: badge = purchases awaiting a rank, reminders every N hours (quiet 22:00–08:00), and the banner clears when you rate.
- Auto-classified purchases do not train the model until you confirm them.
- Tests: `npm test`.
