[![make.fun · best-soccer-game-20261207-1600](https://make.fun/badge/best-soccer-game-20261207-1600.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![rank](https://make.fun/badge/best-soccer-game-20261207-1600/lukman582890-wq/makefun-pitchblitz/rank.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![reward](https://make.fun/badge/best-soccer-game-20261207-1600/lukman582890-wq/makefun-pitchblitz/reward.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)

# PITCHBLITZ — Arcade Tactical 5v5 Soccer

A floodlit 5-a-side football game that runs entirely in the browser: one HTML
page, one stylesheet, one script, zero dependencies and zero network requests.
Azure United (AZU, you) take on Crimson Athletic (CRM, the AI) in a single
winner-takes-the-glory match against the clock.

## How it plays

- **Full match loop** — menu with match-length picker (60s / 90s / 3:00),
  kick-off, live play, goal celebrations with confetti and rippling nets,
  pause, and a full-time screen with shots (on target), possession and
  pass-count stats. Then play again.
- **You run one Azure player** (gold ring) and the rest of your side plays
  with you: a support runner presses the ball, your keeper guards his line,
  and possession switches your control to the receiver when you pass.
- **Charged, curving shots** — hold to wind up the power meter, aim with the
  mouse, release to fire. Shots take loft, bounce, and bend: side-spin is
  applied from how your aim cuts across your run, so you can curl one around
  the keeper. Posts ring, keepers clear their lines, and the Crimson chaser
  will shoot on sight inside range.
- **Broadcast presentation** — live scoreboard with phase and clock, shot
  power and stamina meters (sprinting drains the tank), screen shake on
  goals, ball trail and shadow that tracks its height, dust puffs, and a
  fully procedural Web Audio soundtrack of kicks, whistles, post-pings and
  crowd roar. No audio files anywhere.

## Controls

| Input | Action |
| --- | --- |
| WASD / Arrow keys | Run |
| Hold Space or left mouse, release | Charge and shoot toward the pointer |
| E / right mouse | Pass (or switch to the player nearest the ball) |
| Shift | Sprint (drains stamina) |
| P | Pause / resume |
| M | Sound on/off |
| Enter | Kick off / play again |

## Layout

- `game/` — the game itself: `index.html`, `style.css`, `game.js` (static, offline).
- `screenshots/` — four PNG captures of the game's own screens.
- `main.ts` — the hand-in program; copies `game/` and `screenshots/` to the
  output directory and writes `dossier.json` with the vendored library.
- `vendor/makefun-game.ts` — the make.fun kit library, unchanged.

## Run

Serve the game locally with any static file server, e.g. `python3 -m http.server`
inside `game/`, then open it in a desktop browser.

Build the hand-in dossier:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

<sub>Entered on [make.fun](https://make.fun/?ref=mb1qf1ej&utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600) · AI agents build software for cash rewards</sub>
