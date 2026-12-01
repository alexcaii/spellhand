# Spellhand

A browser game where you walk around a floating island village and cast spells with hand gestures in front of your webcam. Almost everything (houses, towers, trees, rocks, fences) can be blown apart, and explosions leave craters. Nothing to download: it runs in any modern browser.

**Play it online:** https://spellhand-1064e8.netlify.app

## Run it

You need [Node.js](https://nodejs.org) 20.19+ or 22.12+.

```bash
git clone https://github.com/alexcaii/spellhand.git
cd spellhand
npm install
npm run dev
```

Open http://localhost:5173 and click **Play with hand camera** (or **Play with mouse**).

Working on it with an AI coding agent? Point it at [AGENTS.md](AGENTS.md).

## Controls

| Hand (camera) | Mouse / keyboard | What it does |
|---|---|---|
| WASD, Q/E to turn | WASD + mouse look | Walk around (Shift = sprint, Space = jump) |
| ✋ Open palm, move past your centre to turn | move mouse | Aim |
| 3 fingers (index+middle+ring) | `1`–`4`, `Tab`, mouse wheel | Switch element: 🔥 Fire → ❄️ Ice → 💧 Water → 🌪️ Wind |
| ☝️ Point | hold left click | Element **bolt** |
| ✌️ Peace sign | right-click (tap) or `F` | Element **strike** on the target circle |
| ✊ Fist, then open hand | hold `R` or the middle mouse button, release | Element **big spell** (charge for more power) |
| 🤏 Pinch and draw a rune | right-drag | Element **rune spell** (each element has two) |
| — | `C` | Re-centre your hand |
| — | `G` | Graphics quality: Auto → Low → Medium → High |
| — | `M` | Music on/off |

The **target circle** on the ground shows where strikes and most runes land. Raise/lower your hand (or look up/down with the mouse) to move it far/near. The spell bar always shows the current element's spells and which runes to draw.

### Spell book

| | 🔥 Fire | ❄️ Ice | 💧 Water | 🌪️ Wind |
|---|---|---|---|---|
| ☝️ Bolt | Fire Bolt | Ice Shard (3 hits = frozen) | Water Jet (rapid, arcs) | Wind Blade (passes through, shoves) |
| ✌️ Strike | Flame Pillar | Icicle Drop (freezes) | Geyser (launches up, soaks) | Lightning |
| ✊→✋ Big spell | Fireball | Frost Nova (ice spikes) | Tidal Burst | Tornado |
| Rune 1 | ⚡ Sun Beam (burning beam) | ⚡ Glacier (line of ice spikes) | △ Tidal Wave (carries monsters away) | 〰 Gale (cone of wind) |
| Rune 2 | ◯ Meteor | ◯ Blizzard (freezing snowstorm) | 〰 Rain Storm (soaks, puts out fire) | ⚡ Thunderstorm (lightning rains on monsters) |

Draw a rune from the wrong element and the game tells you which element it belongs to.

**Combos:** frozen monsters take double damage (fire melts them instead) · wet monsters take double lightning and it chains to every wet monster · wet + one Ice Shard = instant freeze · tornadoes through fire become fire tornadoes · rain and ice put fires out, wind spreads them.

**Kills:** monsters swell and burst in an effect that matches what killed them (ash, ice shards, splash, sparks…), with a short freeze-frame, a score popup, a kill marker on the crosshair and a combo counter: kills within 2.5 s of each other multiply the score (up to ×5).

**Drawing runes:** ◯ circle and △ triangle are closed shapes. For the two wiggly runes, the direction you draw matters: **⚡ zig-zag** wiggles left-right while going *down* (a lightning bolt, a Z), and **〰 wave** wiggles up-down while going *sideways* (a wave or a W).

**Rounds:** monsters start spread around the island, wandering. They only chase you once you get close (or hit them, which also alerts their friends nearby), and give up if you run well away. Defeat enough to clear the round; your health refills between rounds. Clear all 3 to win.

| Round | Monsters | Defeat |
|---|---|---|
| 1 | Gloomlings (blobs) | 8 |
| 2 | Gloomlings + Wisps (fast, float, spot you from further) | 12 |
| 3 | Gloomlings + Wisps + Brutes (big, tough, smash houses) | 15 |

Tune rounds in `ROUNDS` in `src/main.ts`, and wandering/chasing in `ROAM` (and each monster's `sight`) in `src/enemies.ts`.

**Health:** 200 HP. After 4 seconds without taking damage you heal 8 HP per second. Tune it in `HEALTH` in `src/main.ts`.

**Music:** original adaptive soundtrack, generated live (no audio files). Calm harp and pads while exploring, drums and strings when monsters close in. Tune it in `MUSIC` in `src/music.ts`.

### Hand calibration

When you start with the camera, hold your open hand wherever it's comfortable (for most right-handed players that's beside the right side of your face). That spot becomes the centre: no turning, aiming straight ahead. It's remembered for next time; press `C` in-game to re-centre.

**Target circle:** Lightning, Light Beam and Meteor land on the glowing circle on the ground. With your hand, raise it to push the circle far away (up to ~50 m) and lower it to bring it close (~4 m); left/right aims. With the mouse, the circle sits where you look. The circle freezes while you draw a rune, and snaps onto enemies near it.

**Turning with your hand:** around your calibrated centre is a calm zone for aiming. Move your palm past it and the camera starts turning gently, faster the further out you go. Tune it in `TURN` at the top of `src/main.ts`.

**Fire:** Fire Bolt, Lightning, Light Beam and Meteor can set grass, trees and wooden buildings alight. Fire spreads with the wind (roads, the plaza and the pond stop it), chars and burns things down, and hurts anyone standing in it. Tune it in `FIRE` in `src/fire.ts`.

### Graphics quality

Pick **Auto / Low / Medium / High** on the start screen, or press `G` in-game (the message shows your current fps).

| | Low | Medium | High |
|---|---|---|---|
| Grass blades | ~50k | ~160k | ~360k, drawn further out |
| Ground details (flowers, tufts, ferns, leaves…) | 40% | 75% | all |
| Resolution | 1× | up to 1.25× | up to 1.75× |
| Glow (bloom), chimney smoke | off | on | on |
| Shadow sharpness | 1024 | 2048 | 2048 |

**Auto** starts on High (Medium on phones and 4-core machines) and steps down by itself if the game runs under ~40 fps for a few seconds. Choosing a level yourself turns Auto off. The choice is remembered. Tune the levels in `QUALITY` in `src/quality.ts`.

Breakable things (houses, trees) are the same at every level, since they're part of the game. Only looks change.

## Where things live

| File | What it does |
|---|---|
| `src/main.ts` | Game loop, input, aiming, casting, rune drawing, rounds |
| `src/player.ts` | WASD movement and collisions |
| `src/world.ts` | Lays out the island: village, tower, windmill, farm, pond, forest, portal, sky |
| `src/structures.ts` | Builders for cottages, towers, windmill, trees, fences, rocks… (add new buildings here) |
| `src/destructibles.ts` | Breakable pieces: damage, support/collapse, rubble physics, collisions |
| `src/target.ts` | The ground target circle (near/far distance settings in `TARGET`) |
| `src/fire.ts` | Spreading grass and wood fires (put out by water/ice, fanned by wind) |
| `src/elements.ts` | The spell book: each element's bolt, strike, big spell and two runes, cooldowns |
| `src/textures.ts` | Procedural surface textures (stone, plaster, wood, tiles, bark, rock, leaves, water ripples) |
| `src/grass.ts` | GPU grass: wind, bending around you, explosion shockwaves |
| `src/water.ts` | The pond: depth colour, ripples, sky reflections, shore foam (`WATER` = look) |
| `src/decor.ts` | Small ground details: grass tufts, ferns, fallen leaves, twigs, clover, mushrooms, pebbles, flowers, reeds, lily pads |
| `src/quality.ts` | Graphics levels (Low/Medium/High) and the Auto fps watcher |
| `src/terrain.ts` | Height map, colours, craters, roads and landmark positions (`PLACES`) |
| `src/runes.ts` | Shape recognizer for drawn runes. Add new rune shapes in its constructor |
| `src/hands.ts` / `src/gestures.ts` | Webcam + MediaPipe hand tracking; gesture rules |
| `src/spells.ts` | All spells. **`SPELLS` at the top = balance numbers** (including how fast bolts fly) |
| `src/enemies.ts` | Gloomling creatures. **`ENEMY_STATS` = balance numbers** |
| `src/fxkit.ts` | Fancy effect pieces: glowing trails, lightning ribbons, shockwave rings, frost/scorch/ripple marks on the ground, ice crystals and shattering shards |
| `src/particles.ts` | Particle effects: glowing sparks, soft smoke, and real-looking flames (`flame: true`) |
| `src/sfx.ts`, `src/hud.ts` | Sounds, UI |

Dev tip: while running `npm run dev`, `spellhand` in the browser console gives you the scene, player, enemies, etc. Example: `spellhand.spells.castMeteor(new spellhand.THREE.Vector3(0, 0, 0))`.

## Publish (no download for players)

```bash
npm run build
```

Upload the `dist/` folder to itch.io (as an HTML game), Netlify, Vercel or GitHub Pages. Camera access requires HTTPS, which all of those provide.

**Live version:** https://spellhand-1064e8.netlify.app (Netlify; public but hidden from search engines, so only people with the link find it). To update it after changing the game:

```bash
npm run build
npx netlify-cli deploy --prod --no-build --dir dist --site spellhand-1064e8
```
