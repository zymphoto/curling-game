# Aurora Bonspiel — a midnight curling game

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/zymphoto/curling-game/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/zymphoto/curling-game/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

Curling, played under the northern lights. Pick your line and weight, release the stone, then
work the broom: sweeping holds the line and carries the stone further, but the brush is only
good for so many seconds per throw. Four ends, eight stones a side, hammer decided by a draw-off
to the button, and an extra end if the house is level.

![Aurora Bonspiel — sweeping a draw into the house](screenshots/1-cover.jpg)

## Run it

No build step and no network: the game is the static folder `game/`.

- **Just play:** open `game/index.html` in desktop Chrome (double-click it, or drag it into a
  tab). Everything — physics, art, sound — is plain Canvas 2D and Web Audio in ES modules, with
  no library, no font download and no request off your machine.
- **Or serve it:** `node serve.ts` (Node 22) puts the same folder on <http://localhost:8080>.

The hand-in script builds the dossier the bounty judge reads:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## How to play

| Input | What it does |
| --- | --- |
| Mouse over the ice | Aim: left/right sets the line, up/down sets the weight (the gauge on the right shows the band: Hog, Guard, Draw, Through, Takeout, Peel) |
| Click | Deliver the stone |
| Hold `Space` or the mouse button | Sweep while the stone is running |
| `A` / `D` or `←` / `→` | Fine-tune the line (hold `Shift` for a lighter touch) |
| `W` / `S` or `↑` / `↓` | Fine-tune the weight |
| `Q` / `E` | Switch curl direction (in-turn / out-turn) |
| `G` | Show or hide the predicted line |
| `F` | Fast-forward the slide |
| `M` | Mute |
| `Esc` | Pause |

Three ways to play from the title card: **Club Match vs AI** (Club Night, Provincial or World
Tour house), **Two Players** on one keyboard, and **Practice Draws** (no score, just the house
and the broom).

![Aiming a come-around draw](screenshots/2-aim.jpg)

## What is simulated

- **The sheet is real.** 45.72 m of pebbled ice, hog lines, tee line, 12/8/4-foot rings and a
  0.1524 m button, with stones 0.29 m across, all to curling's regulation dimensions.
- **Weight is a speed, not a slider.** The weight dial is a curve through measured draw,
  guard and takeout speeds; the HUD tells you the distance the weight will carry on *this* ice.
- **Ice changes every end.** Each end rolls a pebble factor of ±6 %, which is about ±1.3 m on a
  draw — read the "Ice · Heavy / Keen / True" chip and the note under it.
- **Curl.** Every stone bends the way its rotation carries it, the bend tightening as the stone
  slows. Sweeping straightens the path a little, holds the speed and carries the stone up to
  ~2.5 m further; the broom has about 3.6 seconds of legs per throw, and it recovers while you
  aim.
- **Collisions.** Stones are circles with elastic bounces, drag and spin, so takeouts carry,
  wicks deflect, and a stone can be raised onto the button. Boards behind the house stop a
  heavy one from leaving the sheet; anything that stops short of the far hog, or leaves through
  the sides, is removed.
- **Scoring and hammer.** Closest stone to the button scores; the other side's stones inside
  the house don't count. The side that scores gives up the hammer; a blank end keeps it; the
  draw-off at the start decides who throws last in the first end.
- **The house AI** reads the same ice you do: it simulates candidate shots with the real
  physics, weighs draws, taps, guards and takeouts, and misses by an amount set by the
  difficulty (Club Night, Provincial, World Tour).

![A takeout into the button](screenshots/3-takeout.jpg)
![The final score](screenshots/4-final.jpg)

## Repository layout

```
game/            the game: index.html, styles.css and src/*.js (ES modules, no dependencies)
screenshots/     four captures of the running game (the first is the cover)
shots.json       the ?shot=… query behind each screenshot
main.ts          hand-in script: copies game/ and screenshots/ to the output dir and writes dossier.json
serve.ts         optional local static server for game/
vendor/          make.fun's vendored library, copied unchanged (buildDossier)
.makefun/        ownership claim for the make.fun account
```

Inside `game/src`: `config.js` (sheet geometry, physics constants, weight knots, teams),
`physics.js` (step, collisions, trajectory tracing), `game.js` (the match state machine: ends,
throws, hammer, scoring, ice), `ai.js` (the house skip), `sheet.js` (house evaluation),
`render.js` (canvas art: ice, house, stones, brooms, spray, trails), `camera.js` (the tracking
broadcast camera), `hud.js` (scorecard, weight gauge, minimap), `audio.js` (synthesised sound),
`input.js`, `scenes.js` (title, end cards, pause), `demo.js` (the scripted `?shot=` scenes used
for screenshots) and `main.js` (loop and wiring).

## Screenshot scenes

Each capture is the running game, frozen at a real moment of a real match by a query string:

| File | Query | Moment |
| --- | --- | --- |
| `1-cover.jpg` | `?shot=sweep&seed=20261230` | a swept draw coming home in end 2 |
| `2-aim.jpg` | `?shot=aim&seed=4242` | reading the line for a draw in end 3 |
| `3-takeout.jpg` | `?shot=takeout&seed=101` | a peel burying into the button |
| `4-final.jpg` | `?shot=final&seed=101` | Frostwick takes the bonspiel 5–2 |

## Development notes

- No dependencies, no bundler, no network. `node --test`-style checks were run outside the repo;
  the game itself needs only a browser.
- `main.ts` (Node 22, standard library plus `vendor/makefun-game.ts`) copies `game/` and
  `screenshots/` into `$MAKEFUN_OUTPUT_DIR` (default `/output`) and writes `dossier.json` with
  `buildDossier` and the scorer's caps; running it twice gives a byte-identical dossier.
- License: MIT (see `LICENSE`).
