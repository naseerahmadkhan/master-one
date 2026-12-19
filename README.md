# Master One (React web)

Nine Men's Morris against the computer, running 100% offline in the browser with editable pure React/SVG/CSS artwork matching the original Android UI.

## Run & Test

```bash
npm install
npm run dev      # local dev server (usually http://localhost:5173)
npm test         # Node engine test suite (symmetry, undo, eval, 3v3)
npm run build    # static production bundle in dist/
```

## Layout

```text
index.html, vite.config.js, package.json
src/main.jsx, App.jsx, styles.css
src/config.js              levels, rating, evaluation weights & tuning, pacing, tablebase toggle
src/engine/                board, zobrist, tt, rules, evaluate, search, rating, tablebase, persistent worker
src/storage/               localStorage budget persistence & cross-game exp/var learning
src/game/                  useMorrisGame controller & humanize pacing helpers
src/components/            Board, PieceCounter, ThinkingGear, dialogs & SVG/CSS artwork
src/screens/               SplashScreen, GameScreen
tests/engine.test.js       automated engine invariants & regression checks
```

## AI Engine Overview

- **Pure Algorithm Mode (No Opening Book):** Every move from ply 0 onward is calculated live by the search engine, with placement-phase root symmetry deduplication and randomized symmetric-twin selection so Ultra stays strong and unpredictable without pre-recorded openings.
- **Search:** Iterative-deepening negamax PVS alpha-beta with aspiration windows, capped capture-only quiescence search (`maxQuiescePlies = 2`), killer/history heuristics, flying-phase move ordering, unconditional repetition checks, ordered capture-only quiescence, incremental 24-bit bitboard masks (`wMask`/`bMask`), O(1) Zobrist repetition keys, and a zero-GC flat typed-array persistent transposition table (`2^20 = 1,048,576` slots, depth-preferred replacement).
- **32-Way Symmetry:** Combines Gasser's (1996) 16 board symmetries (rotations, flips, inner/outer ring swap) with color-swap normalization so the `localStorage` experience/variation tables share lessons across White and Black.
- **Evaluation:** All weights and tactical constants live in `src/config.js` (`EVAL` and `EVAL_TUNING`) and remain strictly invariant under all 32 symmetries, covering opening junction control, sliding double-mill hinges, placement/midgame/endgame forks, non-linear blockade cliffs, locked mills, symmetric dead-end corner penalties, and conservative pressure-draw bias.
- **Difficulty & Adaptive Rating:**
  - `Beginner` (10 nodes), `Intermediate` (3,000 nodes), and `Master` (200,000 nodes) adapt between games (`win ×1.25`, `loss ×0.85`, `draw ×1.0`, `quit early ×0.97`) and are **clamped at Master** so players are never auto-promoted into Ultra.
  - `Ultra` (`2,000,000` base / `4,000,000` escalated nodes, `12s` / `16s` caps, zero variety margin) must be selected explicitly from the Level dialog, rotates four strategic profiles for variety, never weakens after a match, and escalates immediately if the human leads or `<= 6` pieces remain.
  - The displayed Elo (`400 + 300 * log10(nodes)`) is a heuristic budget scale rather than a calibrated tournament rating, and Ultra is strong but not mathematically unbeatable (Nine Men's Morris is a solved draw requiring multi-GB retrograde tables).
- **Persistent Web Worker:** One worker is reused across turns to avoid per-move startup and serialization overhead.
- **Exact 3v3 Retrograde Tablebase (`public/tb3v3.bin`):** Replaces the old buggy `f3v3.64b` file (`TABLEBASE.enabled = true`). Solves all 2,691,920 valid 3v3 flying positions (169,626 canonical under 16-way spatial symmetry) with exact Distance-To-Mate (DTM), verified with 0 errors across 5,000 random Bellman checks.


## Engine correctness notes

- Transposition-table probes include the quiet-ply counter because draw proximity changes the value of an otherwise identical board position.
- Search move application is paired with `try/finally` undo so node/time aborts cannot leave the search state mutated while unwinding.
- If the Web Worker fails asynchronously, pending requests are retried through the main-thread fallback engine instead of leaving the game stuck in its thinking state.
