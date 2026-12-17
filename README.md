# Master One (React web, plain JavaScript)

Nine Men's Morris against the computer, running in the browser. The engine, rules and
game controller are the same as in the React Native version.

## Run it

```
npm install
npm run dev
```

Open the address Vite prints (usually http://localhost:5173).
`npm run build` makes a static site in `dist/` that you can upload to any web host.

## Layout

```
index.html, vite.config.js, package.json
src/main.jsx, App.jsx, styles.css
src/config.js              levels, rating, evaluation weights, timing (edit numbers here)
src/engine/                board, rules, evaluate, search, rating (shared with the native app)
src/game/useMorrisGame.js  game controller (shared with the native app)
src/storage/storage.js     saves the search budget in localStorage
src/components/            Board (SVG), PieceCounter, ThinkingGear, Dialog, LevelDialog, AboutDialog
src/screens/               SplashScreen, GameScreen
```

Difficulty and rating work exactly as in the native version: level = search budget
(Beginner 10, Intermediate 3000, Master 200000 nodes), rating = 400 + 300 * log10(nodes),
and the budget changes after each game (win x1.25, loss x0.85, draw x1.0, quit early x0.97).

Each move also has a hard time cap (`SEARCH.maxMs`, 5 seconds), so a slow device never freezes on Master.
If Master feels too slow on your emulator, lower the Master `nodes` value or `maxMs` in `src/config.js`.
