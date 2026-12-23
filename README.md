# Master One - Nine Men's Morris (React + Vite)

A client-side Nine Men's Morris game with four AI levels, adaptive strength and an AI that studies
its own losses. Everything runs in the browser; the only network request is the 515 KB endgame
table (`public/tb3v3.bin`) that is downloaded when the game starts.

## Quick start

```bash
npm install
npm test          # engine, client, attack, book, forced-mill, learning and controller tests (no browser needed)
npm run dev       # play it
npm run build     # production build (VITE_BASE=/sub/folder/ npm run build for a sub-folder host)
```

## Levels and adaptive strength

| Level | Search budget | Notes |
|---|---|---|
| Beginner | 10 nodes | one-move lookahead, no variety |
| Intermediate | 3,000 nodes | default for a new player |
| Master | 200,000 nodes | top of the adaptive range |
| Ultra | 2,000,000 nodes (4,000,000 when behind) | rotating personalities, selected explicitly |

* **Adaptive play** changes the saved node budget after every game: a player win multiplies it by
  1.6, an engine win by 0.65, and a run of the same result accelerates the step (five straight wins
  take Intermediate to Master). Draws reset the streak.
* **Ultra is a mode, not a rating.** Choosing it, or playing it, never changes the saved adaptive
  rating or the win/loss streak, and adaptation can never move a player into Ultra.
* Ultra is the strongest level but **not unbeatable**: Nine Men's Morris is a draw with perfect play.

### Ultra's attacking style (all values in `config.js`, measured at equal nodes)

* **Five personalities**, one picked per game: Apex Hunter, Junction Striker, Mobility Squeeze, Double-Mill
  Builder and Shadow Assassin (the sharpest: heavy weight on live threats and mills; as strong as Hunter).
* **Pressure tie-break** (`ULTRA.attackBias`): among moves the search rates as equal, it prefers the ones that
  leave more threats and mills, instead of choosing at random. Moves stay varied (softmax, not "always the top one").
* **Tie window** (`ULTRA.baseVarietyMargin = 8` points): a window of 4-12 is equally strong, 25 is clearly weaker.
* **Draw contempt is OFF** (`ULTRA.contempt = 0`): 25 changed nothing and 70 lost 8-22 without reducing draws.
  The draws come from genuinely balanced positions, not from the engine choosing to repeat.
* Attack settings switch off automatically once Ultra is behind, so it plays for safety when it must.

## Opening book (`public/opening-book.json`, `src/engine/openingBook.js`, `src/engine/forcedMill.js`)

Ultra answers its first two stones (in either colour) from a book built offline: 185 positions, 27 KB, searched at
300,000 nodes each. Every move the search verified as within 12 points of the best is kept, and each one carries
**exact brute-force data** (`forcedMill.js`, a proof that considers every reply, not an estimate):

* **Trap value** - the share of the opponent's replies after which we can force a mill within 4 of our own stones
  (i.e. replies that lose a stone by force).
* **Safety flag** - the opponent can force a mill against this move within 4 stones. Unsafe moves are never played
  while a safe one exists. (23% of the moves in the previous, search-only book were unsafe.)

White (the first player) and Black are configured separately (`BOOK.white`, `BOOK.black`): White leans harder toward
trap lines (it attacks), Black first keeps only safe replies and counter-attacks more mildly. Among the moves left,
Ultra chooses by weighted random: attacking pressure x trap value x its own results with the line (stored in
`localStorage`; lines that lost become rarer, a line marked as a mistake by the post-game analysis is never played).

Limits: "wins a stone" is not "wins the game", the lookahead is 4 stones, and it was measured against engines, not people.
Rebuild or deepen it with `npm run book` (depth 2) or `node tools/build-opening-book.mjs --depth 3 --nodes 300000`
(about x45 slower per extra level; resumable). Without the file the game simply searches every move.

## How the AI works (`src/engine`)

* `search.js` - iterative-deepening principal-variation search with aspiration windows, a
  transposition table, killer/history move ordering, capped quiescence, repetition handling and
  symmetry-aware root move grouping. Late-move reductions exist but are **off** (`SEARCH.lateMoveReductions`):
  they were no stronger and made results depend on table contents.
* `evaluate.js` - material, mobility, mills, threats/forks, blocked stones, with tunable weights in `config.js`.
* `tablebase.js` - exact 3-vs-3 flying endgame (verified against an independent solver on all
  2,691,920 positions). Wins and losses that cannot finish before the 50-ply quiet-move draw are scored as draws.
* `rules.js`, `board.js`, `zobrist.js`, `tt.js` - bitboard rules, geometry, hashing and the table.
* `rating.js` - adaptive budget maths.

## Learning from games (`src/storage`, `src/engine/analysis.js`)

1. **During play** each position the engine reached gets a small bias after a win/loss/draw, so lines
   that lost are slightly less attractive next time (`learning.js`).
2. **After a lost game** (Intermediate and up) a background worker re-examines the engine's last 16
   moves with a much larger search. A move is only called a *mistake* if a clearly better move exists,
   the verdict survives a second, larger search, and the position was not already hopeless.
   The position the mistake led to is remembered with a strong penalty (and the better move's position with a
   small bonus), stored by symmetry-canonical key, so it also applies to rotated/mirrored copies and
   to transpositions. Corrections are never diluted by later win/loss nudging.
3. It is a **repair mechanism for known mistakes**, not self-play training: it cannot fix positions the
   engine has never lost from, and the memory is local to one browser (`localStorage`).

## Cyberdemon (level 5)

Ultra's engine at twice the search budget (4M nodes, 16 s), plus: the Cyberdemon evaluation weights (`CYBERDEMON_WEIGHTS`),
a **cliff tie-break** (among equal moves, prefer the one after which most replies look clearly worse for the opponent),
**cold conversion** (when clearly ahead, play the best move without variety), a sharper opening book (trap lines are
strongly preferred but never the only option, so line statistics can still steer it) and dramatic pacing (instant
captures, a dread pause only for forced wins and lone good moves while clearly winning).

Measured engine vs engine at EQUAL nodes (30,000 each, opening book on both sides, random opening off), Cyberdemon's
settings against Ultra's: **140 wins, 38 losses, 105 draws over 283 games** (about +130 Elo). The strength comes from the
new weights and the cliff tie-break **together**: weights alone 42-34-37, cliff alone 35-46-46, both 38-14-23; the sharper book adds
nothing measurable. Cyberdemon at 30,000 nodes still loses to Ultra at 90,000 nodes (10-22-23), so the approach is worth
roughly two to three times the search, not more. Not yet measured: higher budgets (200,000+) and human opponents.

## Experiments you can run (`tools/`)

* `node tools/match.mjs <nodes> <seconds> <firstSeed> '<optionsA JSON>' '<optionsB JSON>'` - engine-vs-engine match with
  alternating colours; options include `useBook`, `forcedGuided`, `greedyMill`, `attackBias`, `varietyMargin`
  (see the header of the file). Example (is a forced-mill finder worth building?):
  `node tools/match.mjs 200000 3000 1 '{"forcedGuided":5,"attackBias":20,"varietyMargin":8}' '{"attackBias":20,"varietyMargin":8}'`
* `node tools/experiment-missed-forced-mills.mjs --games 300 --engineNodes 200000 --maxK 6 --seconds 3000` - counts how
  often the engine's move keeps a forced mill that the exact solver finds. Note: a "miss" is not necessarily a mistake
  (the engine often prefers a stronger plan than taking a mill immediately), so judge ideas by match results.
* `node tools/build-opening-book.mjs --depth 3 --nodes 300000` - deeper opening book (resumable, hours).

## Reliability (`src/game/engineClient.js`)

Every engine request is answered. If the worker cannot start, throws, crashes or hangs (watchdog =
search time cap + 8 s) the client falls back to a smaller main-thread search and, as a last resort,
to any legal move. New Game cancels a running search instead of queueing behind it.

## Project layout

```
src/
  engine/   search, evaluation, rules, tablebase, analysis (+ two Web Workers)
  game/     useMorrisGame (controller), engineClient (worker lifecycle), humanize (think time)
  storage/  localStorage helpers and learning stores
  screens/, components/, assets/   React UI, fonts and artwork
tests/      engine, engineClient, learning and controller tests (controller test runs the real hook
            with a tiny React stand-in, so no browser or build is needed)
public/     tb3v3.bin (endgame table), opening-book.json, ic_launcher.png
tools/      build-opening-book.mjs (offline book generator, uses forcedMill.js)
```

## Deployment notes

* Sub-folder hosting: `VITE_BASE=/games/morris/ npm run build` (keep it an absolute path; the worker
  downloads `tb3v3.bin` relative to it). If the table cannot be loaded the game still works, the endgame is then
  played by search and a warning is logged in the console.
* Browsers need module-worker support (Chrome 80+, Safari 15+, Firefox 114+).
* The bundled `OCRAEXT.TTF` font ships with Microsoft products - confirm you may redistribute it
  before publishing publicly.
