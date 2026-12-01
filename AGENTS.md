# Guide for AI coding agents

Spellhand is a browser game: walk around a floating island and cast elemental spells with webcam hand gestures (or mouse/keyboard). Everything is breakable. It's plain TypeScript + three.js, bundled by Vite. No backend, no game engine, no asset files (all textures, sounds and music are generated in code).

Read `README.md` for the player-facing controls, spell list and the file map.

## Get it running

Requirements: **Node.js 20.19+ or 22.12+** (`.nvmrc` says 22) and npm.

```bash
npm install        # also copies MediaPipe's wasm into public/mediapipe (postinstall script)
npm run dev        # http://localhost:5173
```

Other commands:

| Command | What it does |
|---|---|
| `npm run build` | Type-check (`tsc`) and build the static site into `dist/` |
| `npx tsc` | Type-check only. Run this after every change. |
| `npm run preview` | Serve the built `dist/` locally |

If hand tracking fails with a missing-wasm error, run `node scripts/copy-mediapipe-wasm.mjs`. The hand model itself is downloaded at runtime from Google's MediaPipe storage (`src/hands.ts`). Browsers only allow the webcam on `localhost` or HTTPS.

## How the code is organised

- `src/main.ts` wires everything up: renderer, input, the game loop (`step()`), casting, rounds, HUD updates.
- One module per system (`spells.ts`, `enemies.ts`, `fire.ts`, `destructibles.ts`, `world.ts`, `structures.ts`, `water.ts`, `particles.ts`, `fxkit.ts`, `music.ts`, ...). The README's "Where things live" table lists them all.
- **Tuning lives in UPPER_CASE constants at the top of each file**: `SPELLS` (spells.ts), `ENEMY_STATS` and `ROAM` (enemies.ts), `ROUNDS` and `HEALTH` (main.ts), `FIRE` (fire.ts), `QUALITY` (quality.ts), `MUSIC` (music.ts), `WATER` (water.ts), `TURN` (main.ts). Prefer changing these over rewriting logic.
- Spell effects are built from `ParticleSystem` (three pools: glowing `particles`, soft `smoke`, and `flames` via `emit({ flame: true, ... })`) plus the pieces in `fxkit.ts` (trails, lightning ribbons, shockwaves, ground marks, ice crystals, shards).

## Rules that keep it fast and stable

- Don't add or remove lights at runtime (three.js recompiles every shader and the game stutters). Reuse the existing lights and change their intensity.
- New materials compile the first time they're drawn. If you add a new effect material, add one to `warmupObjects()` in `fxkit.ts` so it compiles at startup.
- Dispose geometries/materials you create per effect when the effect ends. Don't dispose shared ones.
- Keep the Low/Medium/High graphics levels in mind (`quality.ts`). Decorative extras should respect them.
- Gameplay objects (breakable pieces, monsters) must behave the same at every quality level.

## Testing changes

There is no automated test suite. Verify like this:

1. `npx tsc` must pass.
2. `npm run dev`, open the page, check the browser console for errors.
3. In dev builds, `window.spellhand` exposes the scene, camera, player, enemies, spells, fire, world, `step()` and more. Examples:
   - `spellhand.spells.castMeteor(new spellhand.THREE.Vector3(0, 0, 0))`
   - `spellhand.enemies.spawn('brute', somePosition)`
   - Pause the loop with `spellhand.renderer.setAnimationLoop(null)` and advance it yourself with `spellhand.step()`. `step()` uses real elapsed time, so wait about 16 ms between calls.
4. Monsters only update while a game is running (after clicking **Play with mouse**). Music starts on the first click or key press. `spellhand.music.setEnabled(false)` silences it, but that setting is saved in localStorage, so turn it back on afterwards.

## Publishing

`npm run build` produces a static site in `dist/` that any static host can serve (Netlify, Vercel, GitHub Pages, itch.io). The camera needs HTTPS. The original author's live copy is on Netlify; deploy your own copy to your own account rather than theirs.

## Status and ideas

- Done: 4 elements × 5 spells, rune drawing, destructible village, spreading fire, 3 rounds with new monster types, adaptive music, graphics quality levels.
- Next on the author's list: **multiplayer** (not started).
