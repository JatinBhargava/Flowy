# Flowy for Android

The RSI 60 and ORB pages as a phone app (Expo SDK 58): the stocks board, NIFTY 50 / BANK NIFTY signals, My bucket, the
ORB trades and Claude's picks, in English, हिंदी and Hinglish. It reads the same saved boards as the website, after the same Google sign-in. It places no orders.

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
