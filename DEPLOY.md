# Deploy / Wrap

## Web (static)
Upload the contents of the `www/` folder to any static host (Netlify, Vercel, GitHub Pages, Cloudflare Pages).
- No build step. No environment variables.
- Must be served over HTTPS (service worker requirement).
- Vercel: import the repo root; `vercel.json` sets `"outputDirectory": "www"`, so no dashboard settings are needed.
- GitHub Pages: publish the `www/` folder and keep the `.nojekyll` file inside it.

## Android APK (Capacitor)
1. `npm install`
2. `npx cap sync android`
3. `npx cap open android` → Build APK in Android Studio.

`capacitor.config.json` and `package.json` are already configured, and `android/` is committed. Use `npx cap add android` only on a fresh clone where the folder does not exist: it regenerates the project and you must re-add the background-service entries below.

### Background service (required for screen-off reminders)
`android/app/src/main/AndroidManifest.xml` must contain:
```xml
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
```
and inside `<application>`:
```xml
<service
    android:name="io.capawesome.capacitorjs.plugins.foregroundservice.AndroidForegroundService"
    android:foregroundServiceType="dataSync"
    android:exported="false" />
<receiver
    android:name="io.capawesome.capacitorjs.plugins.foregroundservice.NotificationActionBroadcastReceiver"
    android:exported="false" />
```
The status-bar icon is `android/app/src/main/res/drawable/ic_stat_safedrive.xml`.

Android 15+ limits `dataSync` foreground services to about 6 hours per day for apps that target SDK 35+. This app targets SDK 34; if you raise it, switch to a longer-lived service type or re-check that limit for multi-hour trips.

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
