# Spellhand

A roguelite you play with your bare hands. Hold your hand up to the webcam and the hand on screen copies it, finger by finger. Point to throw bolts, flash a peace sign to call down strikes, and pinch to draw glowing runes in the air.

Start in a floating village. Step through its portals into four wild worlds, blast monsters for their coins, and bring the coins home to the **Hand Emporium**. There you can trade your human hand for a goblin's, a wizard's, and finally a demon's. Each new hand is stronger and lets you draw harder runes for bigger spells. Almost everything can be blown apart. Nothing to download: it runs in any modern browser.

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

## How a game goes

1. **The village** is safe: no monsters. Walk up to the striped pavilion on the square to open **the Hand Emporium**, then head north to the **portal plaza**.
2. **Walk into a portal.** Each world has three waves: first walkers, then fliers join, then brutes. Monsters wander until you get close (or hit them), then chase you.
3. **Monsters drop coins.** They fly to you when you're near. Clear all three waves and you get a treasure shower, and the next world's portal opens back home.
4. **Go home through the portal you arrived by** (it's behind where you start). You can leave any time. Coins you carry are only banked once you're home. If you fall, you keep half.
5. **Spend:** better hands and upgrades. Then go again, further out.

### The worlds

| Portal | World | Monsters (walker · flier · brute) | Notes |
|---|---|---|---|
| ★ | **Whisperwood**: overgrown forest, standing stones, a lake | Gloomling · Wisp · Brute | Open from the start |
| ★★ | **Frostfang Peaks**: snowfields, a frozen lake, aurora | Frostling · Ice Wraith · Yeti | Immune to freezing, weak to fire |
| ★★★ | **Ember Wastes**: black rock, lava rivers, ash falling | Magma Slime · Ember Wisp · Obsidian Golem | Lava burns you; they shrug off fire, hate water and ice |
| ★★★★ | **The Abyss**: shattered realm under an eclipsed sun | Shade · Watcher · Abyssal Demon | Void rifts hurt; toughest monsters, richest rewards |

Each trip builds a fresh layout. Tune a world's difficulty and rewards in `WILD_DEFS` in `src/biomes.ts` (`hpMul`, `dmgMul`, `coinMul`, `clearBonus`, `waves`).

### Hands and upgrades (the Hand Emporium)

| Hand | Price | Power | Unlocks |
|---|---|---|---|
| 🖐 Human | — | ×1 | Bolts ☝️ and strikes ✌️. No rune drawing |
| 👺 Goblin | 250 | ×1.7 | Big spell ✊→✋ and **◯ circle** runes |
| 🧙 Wizard | 1200 | ×2.8 | **☆ star** runes |
| 😈 Demon | 4000 | ×4.5 | **🌀 spiral** runes: world-ending spells |

Upgrades: **Power** (+15% damage), **Vitality** (+40 max health), **Haste** (−8% cooldowns), **Greed** (+20% coins, coins fly to you from further away). Owned hands can be swapped any time. Prices and power live in `HANDS` and `UPGRADES` in `src/progress.ts`. Progress is saved in the browser. **For testing, a new save starts with 9,999 coins and every portal open** (`START_COINS` and `START_CLEARED` in `src/progress.ts`; set both to 0 for the real game).

The hands are soft cartoon hands sculpted in code (chunky fingers, big thumb; the goblin and demon get claws, the wizard rings and glowing tattoos), rigged with 17 bones that follow the 21 joints the camera tracks. With the camera, the hand on screen also moves to wherever your real hand is, comes closer when you pull your hand toward you and moves away when you push it toward the camera, and pinches all the way closed when you do. With the mouse, it acts out each gesture.

**Buying with your hand:** in the shop a ring follows your palm. Put it on a card, then touch your thumb and index fingertip together 🤏 to click. Make a fist ✊ to leave. After you leave, the shop won't reopen until you lower your hand or step away.

## Controls

| Hand (camera) | Mouse / keyboard | What it does |
|---|---|---|
| WASD, Q/E to turn | WASD + mouse look | Walk around (Shift = sprint, Space = jump) |
| ✋ Open palm, move past your centre to turn | move mouse | Aim |
| 3 fingers (index+middle+ring) | `1`–`4`, `Tab`, mouse wheel | Switch element: 🔥 Fire → ❄️ Ice → 💧 Water → 🌪️ Wind |
| ☝️ Point | hold left click | Element **bolt** |
| ✌️ Peace sign | right-click (tap) or `F` | Element **strike** on the target circle |
| ✊ Fist, then open hand | hold `R` or the middle mouse button, release | Element **big spell** (Goblin Hand+) |
| 🤏 Pinch and draw a rune | right-drag | Element **rune spell** (needs a hand that can hold it) |
| ✋ Hold an open palm near the shop | `E` near the shop | Open the Hand Emporium (in the shop: point and pinch to buy) |
| 👃 Put your index fingertip on your nose for a moment, then pinch and snap your finger open | `B`, then click | Pick a booger and flick it at a monster (big damage, sticky) |
| — | `C` | Re-centre your hand |
| — | `G` | Graphics quality: Auto → Low → Medium → High |
| — | `M` | Music on/off |

The **target circle** on the ground shows where strikes and most runes land. Raise or lower your hand (or look up and down with the mouse) to move it far or near. The spell bar always shows the current element's spells, which runes to draw, and what's still locked.

### Spell book

| | 🔥 Fire | ❄️ Ice | 💧 Water | 🌪️ Wind |
|---|---|---|---|---|
| ☝️ Bolt | Fire Bolt | Ice Shard (3 hits = frozen) | Water Jet (arcs, soaks) | Wind Blade (passes through, shoves) |
| ✌️ Strike | Flame Pillar | Icicle Drop (freezes) | Geyser (launches up, soaks) | Lightning |
| ✊→✋ Big spell | Fireball | Frost Nova (ice spikes) | Tidal Burst | Tornado |
| ◯ Circle rune | Sun Beam (burning beam) | Glacier (line of ice spikes) | Tidal Wave (carries monsters away) | Gale (cone of wind) |
| ☆ Star rune | Meteor | Blizzard (freezing snowstorm) | Rain Storm (soaks, puts out fire) | Thunderstorm |
| 🌀 Spiral rune | **Inferno** (meteor shower) | **Absolute Zero** (everything freezes, glaciers burst out in a star) | **Tsunami** (a towering wave, then rain) | **Tempest** (three tornadoes and a storm) |

**Drawing runes:** with the camera, your hand moves twice as far as the rune it draws, for calm, precise strokes (like mouse sensitivity; change it with `RUNE_DRAW.sensitivity` in `src/main.ts`). ◯ is one smooth loop back to the start. ☆ is a five-pointed star in one stroke (keep the points sharp). 🌀 winds round twice, getting smaller (or bigger). Size, rotation and direction don't matter. If it doesn't take, the game tells you what to fix.

**Combos:** frozen monsters take double damage (fire melts them instead) · wet monsters take double lightning and it chains to every wet monster · wet + one Ice Shard = instant freeze · tornadoes through fire become fire tornadoes · rain and ice put fires out, wind spreads them.

**Kills:** monsters swell and burst in an effect that matches what killed them, spill coins, and score with a combo counter (kills within 2.5 s multiply the score, up to ×5).

**Health:** 200 HP (+40 per Vitality level). After 4 seconds without damage you heal 8 HP a second, and you heal fully between waves. Tune it in `HEALTH` in `src/main.ts`.

**Music:** original adaptive soundtrack, generated live (no audio files). Calm while exploring, drums and strings when monsters close in. Tune it in `MUSIC` in `src/music.ts`.

### Hand calibration

When you start with the camera, hold your open hand wherever it's comfortable (for most right-handed players that's beside the right side of your face). That spot becomes the centre: no turning, aiming straight ahead. It's remembered for next time; press `C` in-game to re-centre. Either hand works: a left hand shows up as a left hand.

**Turning with your hand:** around your calibrated centre is a calm zone for aiming. Move your palm past it and the camera starts turning gently, faster the further out you go. Tune it in `TURN` at the top of `src/main.ts`.

**Fire:** Fire Bolt, Lightning, Sun Beam and Meteor can set grass, trees and wooden buildings alight. Fire spreads with the wind, chars and burns things down, and hurts anyone standing in it. Tune it in `FIRE` in `src/fire.ts`.

### Graphics quality

Pick **Auto / Low / Medium / High** on the start screen, or press `G` in-game (the message shows your current fps).

| | Low | Medium | High |
|---|---|---|---|
| Grass blades | ~50k | ~160k | ~360k, drawn further out |
| Ground details (flowers, tufts, ferns, leaves…) | 40% | 75% | all |
| Resolution | 1× | up to 1.25× | up to 1.75× |
| Glow (bloom), chimney smoke | off | on | on |
| Shadow sharpness | 1024 | 2048 | 2048 |

**Auto** starts on High (Medium on phones and 4-core machines) and steps down by itself if the game runs under ~40 fps for a few seconds. Choosing a level yourself turns Auto off. Tune the levels in `QUALITY` in `src/quality.ts`. Breakable things and monsters are the same at every level.

## Where things live

| File | What it does |
|---|---|
| `src/main.ts` | Game loop, input, aiming, casting, rune drawing, travel between worlds, waves, coins, death |
| `src/biomes.ts` | **The four outer worlds** (`WILD_DEFS`): ground shape and colours, sky, light, weather, lakes, monsters, waves, difficulty, rewards |
| `src/world.ts` | Builds the village hub (`createHub`) and an outer world (`createWilds`): sky, island, buildings, plants, portals |
| `src/terrain.ts` | Height map, ground shader (glowing cracks, snow glints), craters; the village's ground (`HUB_TERRAIN`, `PLACES`) |
| `src/landmarks.ts` | Portal gates and the Hand Emporium pavilion with its shopkeeper |
| `src/progress.ts` | **Saved progress, hands and upgrades** (`HANDS`, `UPGRADES` = prices and power) |
| `src/shop.ts` | The shop window (buy / equip; hand-camera pointing and pinching) |
| `src/coins.ts` | Coins bursting out of monsters and flying to you |
| `src/handgen.ts` | Sculpts the hands (signed distance field → mesh), skin weights, gesture poses |
| `src/handworker.ts` | Runs `handgen` in a Web Worker so building a hand never stutters the game |
| `src/viewhand.ts` | The hand on screen: rigging to the tracked joints, skin shader (pores, wrinkles, veins, scales, tattoos), sleeves, rings, shop pictures |
| `src/monsters.ts` | Monster looks per world and what they resist (`SKINS`) |
| `src/enemies.ts` | Monster behaviour. **`ENEMY_STATS` and `ROAM` = balance numbers** |
| `src/player.ts` | WASD movement and collisions |
| `src/structures.ts` | Builders for cottages, towers, trees, snowy pines, dead trees, crystal spires, bones, obelisks… (add new things here) |
| `src/destructibles.ts` | Breakable pieces: damage, support/collapse, rubble physics, collisions |
| `src/target.ts` | The ground target circle (near/far distance settings in `TARGET`) |
| `src/fire.ts` | Spreading grass and wood fires (put out by water/ice, fanned by wind) |
| `src/elements.ts` | The spell book: each element's bolt, strike, big spell and three runes, cooldowns |
| `src/spells.ts` | All spells. **`SPELLS` at the top = balance numbers** |
| `src/runes.ts` | Reads drawn runes (◯ ☆ 🌀) by measuring the stroke (`RUNE` = how forgiving) |
| `src/textures.ts` | Procedural surface textures (stone, plaster, wood, tiles, bark, rock, leaves, water ripples) |
| `src/grass.ts` | GPU grass: wind, bending around you, explosion shockwaves |
| `src/water.ts` | Water, frozen lakes, lava and the void |
| `src/decor.ts` | Small ground details: grass tufts, ferns, leaves, mushrooms, pebbles, flowers, reeds, lily pads |
| `src/quality.ts` | Graphics levels (Low/Medium/High) and the Auto fps watcher |
| `src/fxkit.ts` | Effect pieces: glowing trails, lightning ribbons, shockwaves, ground marks, ice crystals, shards |
| `src/particles.ts` | Particle effects: glowing sparks, soft smoke, and real-looking flames (`flame: true`) |
| `src/hands.ts` / `src/gestures.ts` | Webcam + MediaPipe hand tracking (2D and 3D joints, which hand); gesture rules |
| `src/sfx.ts`, `src/hud.ts` | Sounds, UI |

Dev tip: while running `npm run dev`, `spellhand` in the browser console gives you the scene, player, enemies, etc. Examples: `spellhand.travel('ember')`, `spellhand.give(5000)` (coins), `spellhand.spells.castMeteor(new spellhand.THREE.Vector3(0, 0, 0))`.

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
