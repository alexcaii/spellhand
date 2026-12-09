# Guide for AI coding agents

Spellhand is a browser roguelite: from a floating village hub you step through portals into four outer worlds, cast elemental spells with webcam hand gestures (or mouse/keyboard), collect coins from monsters and buy better hands (human → goblin → wizard → demon) that unlock harder runes and stronger magic. Everything is breakable. It's plain TypeScript + three.js, bundled by Vite. No backend, no game engine, no asset files (all models, textures, sounds and music are generated in code; the hands are sculpted procedurally in a Web Worker).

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

- `src/main.ts` wires everything up: renderer, input, the game loop (`step()`), casting, travel between worlds (`travel()`), waves, coins, death, HUD updates.
- One persistent `THREE.Scene` holds the lights, particles, monsters, coins and spell effects. Each world (`createHub` / `createWilds` in `world.ts`) is a `root` group that is added on arrival and disposed on departure; `spells.setWorld()` and `fire.setWorld()` re-point the systems at the new ground and buildings. The global `heightAt()` always answers for the current world.
- The first-person hand is a separate scene (`ViewHand` in `viewhand.ts`) drawn by a second `RenderPass` after the world, with the depth buffer cleared, so it never clips into walls.
- One module per system (`spells.ts`, `enemies.ts`, `monsters.ts`, `fire.ts`, `destructibles.ts`, `world.ts`, `biomes.ts`, `landmarks.ts`, `structures.ts`, `coins.ts`, `shop.ts`, `progress.ts`, `handgen.ts`, `viewhand.ts`, ...). The README's "Where things live" table lists them all.
- **Tuning lives in UPPER_CASE constants at the top of each file**: `SPELLS` (spells.ts), `ENEMY_STATS` and `ROAM` (enemies.ts), `SKINS` (monsters.ts), `WILD_DEFS` (biomes.ts: each world's look, monsters, waves, difficulty, rewards), `HANDS` and `UPGRADES` (progress.ts: prices and power), `HEALTH`, `BASE_COINS` and `TURN` (main.ts), `COINS` (coins.ts), `RUNE` (runes.ts), `HAND_SHAPE` and `POSES` (handgen.ts), `VIEW_HAND` (viewhand.ts), `FIRE` (fire.ts), `QUALITY` (quality.ts), `MUSIC` (music.ts), `WATER` (water.ts). Prefer changing these over rewriting logic.
- Progress (coins, owned hands, upgrades, cleared worlds) is saved in localStorage under `spellhand.save.v3`. New saves start with `START_COINS` (9999 for testing) and all worlds open (`START_CLEARED`). `TEST_MODE` in progress.ts keeps coins topped up to `START_COINS` after every purchase; for a real game set `TEST_MODE = false` and both start values to 0.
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
   - `spellhand.travel('frost')` (worlds: `hub`, `woods`, `frost`, `ember`, `void`); `spellhand.world` is the current world
   - `spellhand.give(5000)` adds coins; `spellhand.save` is the saved progress (call `spellhand.applyProgress()` after editing it)
   - `spellhand.spells.castMeteor(new spellhand.THREE.Vector3(0, 0, 0))`
   - `spellhand.enemies.spawn('brute', somePosition, { skin: 'yeti' })`
   - Pause the loop with `spellhand.renderer.setAnimationLoop(null)` and advance it yourself with `spellhand.step()`. `step()` uses real elapsed time, so wait about 16 ms between calls.
4. Monsters only update while a game is running (after clicking **Play with mouse**), and only exist in the outer worlds. Music starts on the first click or key press. `spellhand.music.setEnabled(false)` silences it, but that setting is saved in localStorage, so turn it back on afterwards.
5. Hand meshes are built in a Web Worker; after editing `handgen.ts`, reload the page (hot reload doesn't restart the worker).

## Publishing

`npm run build` produces a static site in `dist/` that any static host can serve (Netlify, Vercel, GitHub Pages, itch.io). The camera needs HTTPS. The original author's live copy is on Netlify; deploy your own copy to your own account rather than theirs.

## Status and ideas

- Done: roguelite loop (village hub, 4 outer worlds with their own terrain/sky/weather/monsters, 3 waves each, coins, death keeps half), the Hand Emporium (4 sculpted hands, 4 upgrades), first-person hand that copies the tracked hand, 3 rune tiers (◯ ☆ 🌀) with 4 ultimate spells, 4 elements, destructible worlds, spreading fire, adaptive music, graphics quality levels.
- Next on the author's list: **multiplayer** (not started).
