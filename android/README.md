# Panda: Flowy for Android

Panda is the app's name; the website is still Flowy. The package `app.flowy.mobile` and the link `flowy://` keep
their names: a new package would be a second app on the phone, and the link is in Supabase's Redirect URLs. The logo is
`assets/logo.svg` on `logo-dusk.svg` (`logo-mono.svg` for Android's one-colour icons); `node scripts/icons.mjs` makes the icons from it.

Home shows the day at a glance and opens every other page. The RSI 60 and ORB pages as a phone app (Expo SDK 58): the stocks board, NIFTY 50 / BANK NIFTY signals, My bucket, the
ORB trades and Claude's picks, in English, हिंदी and Hinglish. It reads the same saved boards as the website, after the same Google sign-in. The owner (only) can place real Groww orders from a passing RSI 60 stock, through the website's order service (`EXPO_PUBLIC_ORDER_URL` in `.env.local`): the server checks who is signed in and every limit, and each order is confirmed by hand.

The app uses plain names for the website's pages: Momentum is RSI 60, Breakouts is ORB, Watchlist is My bucket (the same saved list), Potential is delta. Cards show the % made; R is in the details.
Index follows each user's own RSI limits, the same on the website (`src/lib/levels.ts`, kept with the account); its chart takes the height the phone has left, so a card fits one screen. 5, 15 and 30 minutes; the 30-minute candles count from 09:15.
Updates (`src/lib/update.ts`): the app looks at this repo's GitHub releases. One counts when its tag is `android-vX.Y.Z` and it has an `.apk`; lines of its notes that start with `- ` are shown as what is new. It must be signed with the same key as the installed app.

Notifications (`src/lib/push.ts`, `server/aitrader/push.py`): through Firebase. `google-services.json` from the Firebase project goes in this folder before a build (not in git); the server has its own key. They work in the installed app only, not in Expo Go.

- **Set up:** `npm install`, then copy `.env.example` to `.env` and fill in the website's two public Supabase values.
- **Sign-in:** `flowy://auth` must be in Supabase → Authentication → URL Configuration → Redirect URLs.
- **App file for a phone:** `npm run apk` (needs Java 21 and `ANDROID_HOME`) →
  `android/app/build/outputs/apk/release/app-release.apk`. It is signed with the test key: good for your own phone, not
  for the Play Store.
- **While working on it:** `npm run phone` and scan the QR code with Expo Go (phone and computer on the same Wi-Fi). For
  sign-in there, also add the `exp://…` address it prints to the Redirect URLs. `npm run web` is a preview
  in the browser, without sign-in.
- **Texts:** write `tt("English")`, then `npm run strings`. Phrases the website doesn't have go in `scripts/own.json`.
- **Checks:** `npm run typecheck`, `npm run lint`, `npx expo-doctor`.

`src/lib/boards.tsx` does the same sums as the website's `rsi60-index.tsx`, and `src/lib/orb.ts` as its `scanner.ts` and
`orb-portfolio.tsx`: change them together. `orb-second.ts` is copied from the website by `npm run strings`.
