[How a drill works](PORTFOLIO.md)

# Dribble Mind for Android

Basketball brain training: timed thinking drills you answer by voice while you dribble.
This repository builds the Android app (an APK you install yourself), the web copy for
GitHub Pages and the page published in Claude, all from one source.

## Install on the phone

1. Open **Releases** in this repository and download the newest `dribble-mind-*.apk`.
2. Open the file on the phone. If Android asks, allow installing apps from this source.
3. On first start, allow the microphone when the level test asks for it.

New versions install over the old one and keep your data, because every build is signed
with the same key. The key is not in this repository: the build reads it from the
`DM_KEYSTORE_BASE64` and `DM_KEYSTORE_PASSWORD` secrets. Keep your own backup of the key file
and its password; without them you cannot update the installed app.

## How it is built

Every push to `main` runs `.github/workflows/android.yml`:

1. `npm ci`, then `python3 tools/build_web.py` writes the web app to `www/`.
2. `npx cap sync android` copies it into the Android project.
3. Gradle builds a signed release APK and publishes it as a GitHub release.

## Layout

| Path | What it is |
| --- | --- |
| `web/src/` | The app: `logic.js` (drills, parsers, programs), `app.js` (UI, runner, stats), `head.html` (styles) |
| `android/app/src/main/java/com/dribblemind/app/` | Native plugin: offline speech recognition, text-to-speech, screen, Bluetooth mic, data file, sharing |
| `tools/build_web.py` | Builds `www/` (Android), `dist/claude.html` and `dist/pages/index.html` |
| `tools/make_icons.py` | Renders the launcher and notification icons (`python3 tools/make_icons.py B`) |

## Adding a sport or a drill later

* A sport is a profile in `SPORTS` in `web/src/logic.js` (its moves and how they are spoken).
* A drill is an entry in `EX_META` (logic.js) plus a runtime in `EXR` (app.js) with `make(level)`
  returning a trial: how to present it, which answer type it takes and how to check it.
