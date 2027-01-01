# Aurora Bonspiel

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

[![rank](https://make.fun/badge/best-curling-game-20261228-2125/zymphoto/curling-game/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

[![reward](https://make.fun/badge/best-curling-game-20261228-2125/zymphoto/curling-game/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

Curling under the aurora: four ends, eight stones a side, a hammer to defend and a broom that decides every draw. Plain canvas 2D and ES modules — no libraries, no build step, no network.

![Aurora Bonspiel — a draw sweeping into the house](screenshots/1-cover.jpg)

## Play

The game is the `game/` folder: static files only. It loads ES modules, so serve it over http rather than opening the file directly.

```
node serve.ts          # http://localhost:8080  (needs Node 22.18 or newer: built-in type stripping, no flags or package.json)
```

Any static server works too, for example `python3 -m http.server 8080` inside `game/`. Then open the page in a modern browser and pick a difficulty and a mode: one player against the AI (Frostwick is you, Halloway is the AI) or two players on one keyboard and mouse. Desktop Chrome above 720 px wide shows the full layout (1280x800 is the reference size for the screenshots) and narrower windows get the compact layout; on-screen touch buttons (Curl, Fast, Pause) appear on touch devices at any width, and the HUD follows a pointer change mid-session.

## Controls

| Input | Action |
| --- | --- |
| Mouse move | Aim: horizontal position sets the line, height sets the weight |
| Click | Deliver the stone during a human aiming turn; keep the button held for a moment after the click (about 150 ms) to sweep |
| Enter | Deliver the stone during a human aiming turn |
| Left / Right, Up / Down | Fine-tune line and weight from the keyboard: 8 cm of line and 0.02 of weight per press, or 1 cm and 0.005 with Shift held |
| Q / E | Curl left / curl right |
| Hold Space (or the mouse button) | Sweep while the stone slides — it carries further and curls less, and drains the stamina bar. Off the ice (title, end card, final card, pause) Space continues or resumes instead |
| Touch | Drag to aim, lift to deliver, and hold the ice to sweep. Tap Curl to switch curl direction, hold Fast to speed up the slide, or tap Pause |
| G | Toggle the aim guide (predicted path) while aiming |
| F (hold) | Fast-forward the slide while a stone is sliding; the camera keeps pace with the stone |
| M (or Mute sound in the pause menu) | Mute / unmute |
| Esc | Pause and resume; also continues from an end card and returns to the title from the final card. While viewing the house, Esc (like any key) returns to the end card |
| Enter / Space | Start the match from the title; continue from an end card; return to the title from the final card; resume from the pause menu (Enter also delivers, and Space is the sweep key) |

On the end card, View house hides the card so you can look at the settled rings; a click on the ice or any key brings the card back (Escape included, so it returns to the end card rather than pausing). On short landscape screens (560 px tall or less) the small "Guide: no sweep" label beside the guide and the release-outcome pill are left out so they do not sit on the rings; the traced line and its end marker still show. A live stone knocked back behind the hog line stays on the aim camera, which pulls back up to 6 m behind the hog to show it; a stone further back than that is marked on the bottom edge of the ice at its own line.
The broom only bites while the delivered stone is still moving faster than about 1.8 m/s, and it bites at full strength once the stone is above about 6.8 m/s; sweeping carries the stone further and cuts its curl, and drains the stamina bar, which refills once you let go.
## Rules

- Four ends, eight stones per team, alternating delivery, the team without the hammer throws first.
- A delivered stone has to cross the far hog line completely, or strike a stone already in play; once it is in play it stays in play even if it is knocked back behind the hog line. A stone that stops short without crossing the hog or touching a stone in play is removed when the delivery ends; a stone whose outer edge touches a side board, that crosses the back line completely, or that is knocked back off the delivery-end board at the bottom of the sheet, leaves play at once.
- Only stones inside the 12-foot ring (or biting it) score. The team with the stone closest to the button scores one point for every stone it has closer than the opponent's best. If the closest stones from opposing teams are equally close to the button, the end is blank and the hammer stays put.
- Every human delivery carries a tiny random error in release speed, worth a few centimetres of draw; the AI's chosen shot is delivered exactly, with only the difficulty's own error added.
- After a scoring end, the hammer passes to the non-scoring team. After any blank end, the same team keeps it. A tie after four ends goes to extra ends, up to four; a match still level after the fourth extra end ends all square.
- The game uses a simplified rule set: there is no free-guard-zone restriction on the first stones of an end.

## Screenshots

| | |
| --- | --- |
| ![Aim view](screenshots/2-aim.jpg) Aiming at the house, guide on | ![Title screen](screenshots/3-title.jpg) Title screen |
| ![Final card](screenshots/4-final.jpg) Final card | |

`screenshots/` holds four real 1280x800 captures of the game running in Chromium; `shots.json` lists the query string each one was taken with (`?demo=sweep&seed=20261230`, `?demo=aim&seed=4242`, `?seed=101`, `?demo=final&seed=101`). The demo queries drop the game straight into a posed scene — a stone sweeping into the house, a mid-match aim, a finished game — which is how the captures were made.

## How it works

- `game/src/config.js` - sheet geometry (2.375 m half width, 21.9456 m far hog line, 28.3464 m tee, 30.1752 m back line), physics constants, the weight-to-release-speed table, teams, difficulty settings.
- `game/src/physics.js` - the stone simulation at 120 Hz: ice-dependent deceleration, curl acceleration perpendicular to travel, sweep that cuts deceleration and curl while the stone is fast, equal-mass stone collisions with restitution and tangential friction (equal and opposite on the two stones, so momentum is conserved) followed by up to eight separation passes that push touching stones apart, targeting less than a tenth of a millimetre of overlap; a stone that comes to rest loses its spin, so it slides straight if it is struck later; and the sheet boundary (a stone whose edge reaches a side board, or that crosses the back line, leaves play at once). `traceShot` runs the same simulation on clones to predict a shot for the guide and for the AI.
- `game/src/game.js` - the match: ends, hammer, throw order, sweeping stamina, house scoring with blank ends and tied closest stones, extra ends, and the AI, which scores a grid of candidate shots (seven lines, eight weights from guards to big takeouts, both curls) on the same unswept trace the guide shows, rewards a front guard a little, and then adds an error that depends on the difficulty. The search is spread over several frames to keep frame times smooth, a finer second pass around the best grid shot sharpens its line and weight, and on the last delivery of the match the AI values winning the match over extra points. The delivered weight is clamped to the band the AI evaluated (0.28 to 0.88), even after the difficulty's own error is added.
- `game/src/render.js` - the canvas renderer: night sky and aurora, the sheet seen from above with hog line, tee line, back line and the rings, stones with their handles and rotation, the aim guide, the brush trail and the sweeping glow. The camera follows the delivered stone and settles on the house when it stops.
- `game/src/main.js` - DOM wiring, input, the requestAnimationFrame loop, WebAudio sound (release, collisions, sweeping noise, chimes) and the HUD.
- `game/index.html`, `game/styles.css` - the page and the theme.

## Hand-in

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` (Node 22.18 or newer, standard library only; it relies on Node's built-in TypeScript type stripping) clears `out/game` and `out/screenshots`, copies both folders beside it and writes `out/dossier.json` with `buildDossier` from the vendored `vendor/makefun-game.ts`. `node serve.ts` is the dev server used to play locally.

## License

MIT — see [LICENSE](LICENSE).
