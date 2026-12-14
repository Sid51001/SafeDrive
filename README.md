# SafeDrive

A zero-backend voice reminder app for driving-safety prompts at set times (SGT).

The Android build runs a foreground service while a drive session is active, so reminders keep speaking with the screen off or while another app (for example Google Maps) is in front. The browser/PWA build stays foreground-only: browsers freeze background pages, so keep the tab visible there. See [Background reliability](#background-reliability-android).

## Run
Serve over localhost or HTTPS: `npx serve www`

## Reminders (`www/data/reminders.json`)
- `clock`: speaks at each `times` entry ("HH:MM").
- `relative`: speaks `offsets` minutes after the first Start of the day.
- `welcome`: once per day on the first Start before `before`.
- `resume`: once per day on Start inside `window`.
Late reminders are spoken if they are less than 2 minutes late; otherwise they are logged as missed.

## In the app
Next-reminder countdown, per-reminder On switches, today's log, 15-minute mute, voice and speed settings, custom reminders, large text.

## Voice
On Android, the app uses the native `@capacitor-community/text-to-speech` plugin, so voice playback is not blocked by browser autoplay rules and the voice list comes from the Android TTS engine. In a normal desktop browser it falls back to `window.speechSynthesis`.

## Background reliability (Android)
Starting a session calls `ForegroundService.startForegroundService()` from `@capawesome-team/capacitor-android-foreground-service`:

- A persistent "SafeDrive is running" notification appears in the quiet `safedrive_drive` channel.
- The service holds a `PARTIAL_WAKE_LOCK`, keeps the app process out of the cached/frozen state and is exempt from Doze, so the 1-second ticker keeps running with the screen off.
- `tick()` always recomputes time from `Date.now()`, so a delayed tick catches up instead of drifting.
- If a reminder is still within the 2-minute grace window it is spoken; otherwise it is logged as missed.
- Ending the session stops the service and removes the notification.
- `tick()` skips DOM updates while the page is hidden and refreshes on return, to save battery on long trips.

Android 13+ asks for notification permission the first time you tap Start. If it is denied the service still runs, but the reminder notification is hidden.

The plugin adds `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `WAKE_LOCK` and the service/receiver declarations to `android/app/src/main/AndroidManifest.xml`. Do not run `npx cap add android` over the committed project, or those entries are lost — see DEPLOY.md.
