# Deploy / Wrap

## Web (static)
Upload the contents of the `www/` folder to any static host (Netlify, Vercel, GitHub Pages, Cloudflare Pages).
- No build step. No environment variables.
- Must be served over HTTPS (service worker requirement).
- GitHub Pages: publish the `www/` folder and keep the `.nojekyll` file inside it.

## Android APK (Capacitor)
1. `npm install`
2. `npx cap add android`
3. `npx cap sync`
4. `npx cap open android` → Build APK in Android Studio.

`capacitor.config.json` and `package.json` are already configured.

## Android icon and splash screen
Source images live in `assets/`:
- `assets/icon.png` — 1024×1024 app icon
- `assets/splash.png` — 2732×2732 splash screen

Regenerate the Android launcher icons, adaptive icons and splash screens with:
```shell
npm run cap:assets
npx cap sync android
```

## iOS note
Background voice on iPhone is limited by WebKit. For reliable background reminders, use local notifications / background audio in a native wrapper.
