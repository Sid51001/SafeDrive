# Deploy / Wrap

## Web (static)
Upload the whole folder to any static host (Netlify, Vercel, GitHub Pages, Cloudflare Pages).
- No build step. No environment variables.
- Must be served over HTTPS (service worker requirement).
- GitHub Pages: add the `.nojekyll` file (already included).

## Android APK (Capacitor)
1. `npm install`
2. `npx cap add android`
3. `npx cap sync`
4. `npx cap open android` → Build APK in Android Studio.

`capacitor.config.json` and `package.json` are already configured.

## iOS note
Background voice on iPhone is limited by WebKit. For reliable background reminders, use local notifications / background audio in a native wrapper.
