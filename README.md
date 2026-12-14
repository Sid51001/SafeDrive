# SafeDrive

A zero-backend, foreground-only PWA that speaks driving-safety reminders at set times (SGT).

**Important:** reminders only play while the app is open and the screen is on. Phones freeze web pages in the background, so a web app cannot remind you with the screen locked. For real background reminders you need a native wrapper with scheduled notifications (see DEPLOY.md).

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
