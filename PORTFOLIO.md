# Dribble Mind · One drill, end to end

I wanted to practice making decisions while dribbling a basketball. Looking down to tap an answer would interrupt the drill, so the Android app accepts spoken answers.

1. In `web/src/logic.js`, `SPORTS` describes movements and `EX_META` lists the drills.
2. In `web/src/app.js`, the drill runtime creates a timed trial and checks the answer.
3. The native Android plugin under `android/app/src/main/java/com/dribblemind/app/` provides speech recognition and speech output.
4. The web build generates the app assets and browser version from the same source. The Android wrapper uses Capacitor.

The [project README](README.md) covers builds and releases. The app records practice results. I have not measured whether those results predict performance in a game.
