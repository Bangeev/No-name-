# Starforge

An open-world 3D space game that runs in the browser. Fly between five space stations, mine asteroids and huge planetesimals, siphon helium-3, salvage derelict wrecks, brave radioactive anomalies for exotic matter, trade and refine twelve materials, and build your ship from what you find. Raider wings hunt the deep belt: fight them with lasers, cannons, missiles and capital weapons, and salvage their wrecks.

Everything is generated in code: ships, stations, planets, the nebula sky, textures and the synthesized sound. There are no asset files.

## Play
```bash
npm install
npm run dev      # dev server with hot reload
npm run build    # static build in dist/, ready to host anywhere
```

## Controls
| Input | Action |
|---|---|
| Mouse | Steer toward the cursor |
| W / S | Thrust forward / reverse |
| A / D, Space / C | Strafe, rise / sink |
| Q / E | Roll |
| Shift | Boost |
| Left / right click | Fire the weapon group on the left / right trigger (a new ship: guns left, mining beam right) |
| 1 – 4 | Put guns, ordnance, mining beam or the capital weapon on the left trigger (Shift + 1 – 4: right trigger) |
| T | Cycle targets. Missiles home on a target held in the lock bracket until it reads LOCKED |
| B | Build mode (1–7 pick block, click place, right click remove, wheel distance) |
| [ / ] / \ | Power pip to engines / weapons / shields (also Insert, Home, Page Up) |
| ' | Power preset: balanced, attack, defence, speed (also End) |
| ; | Shield facing: all round, front, rear (also Page Down) |
| F | Dock at a nearby station (the station menu opens the Shipyard) |
| N | Scanner pulse: identifies sites within 5 km, marks deposits, shows unknown signals further out |
| G (hold) | Salvage the cargo container next to you |
| V | Chase or cockpit camera |
| Esc | Pause menu (leaves build mode or the station first) |
| H / M | Controls and settings (graphics, sound) / mute |
| ` (backquote) | Performance overlay: frame rate, frame time, draw calls |

### Play on iPhone or iPad like an app
Open the game's address in Safari, tap **Share**, then **Add to Home Screen**. Starforge gets its own icon and opens full screen with no browser bars. After the first launch it also works offline (multiplayer needs a connection). Updates arrive the next time you open it online. Saves live on the device, separate from Safari's copy of the page. Android Chrome offers **Install app** the same way.

On phones and tablets the left stick flies and the right stick steers. **Fire** shoots the left trigger group and **Mine** the right one (the mining beam on a new ship).

## Code map
| File | What it does |
|---|---|
| `src/main.js` | Game loop, flight, mining, docking, market, saving, HUD |
| `src/sky.js` | Nebula baked once into a cube map, realtime stars and sun, PMREM environment for reflections |
| `src/post.js` | Post-processing per quality tier: bloom, MSAA or FXAA, ACES grade, sun flare, grain |
| `src/fx.js` | Laser beam, impact flare, explosion shockwaves, shield hits, warp streaks |
| `src/planets.js` | Planet textures, atmospheres, rings |
| `src/asteroids.js` | Chunked, endless asteroid field and ore types |
| `src/stations.js` | The five stations, their economy data and specialities |
| `src/ship.js` | Player ship and traffic drones |
| `src/shipdesign.js` | Public ship API: `createShipRuntime(blueprint)`, stats, blueprint decoding, multiplayer appearance |
| `src/shipyard.js` | Shipyard: the part editor for your ship, opened while docked (blueprint book, share codes, salvage fitting) |
| `src/core/` | Modular ship core: grid and rotations, layout and attachment checks, chunked merged meshes with face culling and a far LOD, the ShipRuntime (part damage, break-off debris, raycasts), blueprints v2, presets, thumbnails |
| `src/parts/structure.js` | Core hull shapes (blocks, slopes, corners, plates, struts, armour) and the starter functional parts |
| `src/pirates.js` | Raider AI (roles, steering, avoidance, retreat), debris, salvage pods |
| `src/parts/weapons.js` | Weapon parts (`w-*`): geometry, mounts, stats, costs, turret heads |
| `src/combat/defs.js` | Weapon and damage tables (pure data) |
| `src/combat/weapons.js` | Player weapon system: groups, aiming, turrets, heat, energy, ammo, lock-on, nova, HUD |
| `src/combat/projectiles.js` | Pooled projectiles (instanced), swept hit tests, explosions |
| `src/combat/enemy-designs.js`, `enemy-mesh.js` | Raider blueprints, stats, wings, loot tables; procedural raider hulls |
| `src/combat/legacy-runtime.js` | Interim ShipRuntime for today's ships (see `src/parts/api.js`) |
| `scripts/balance.mjs` | `npm run balance`: time-to-kill table and fight simulations |
| `src/build.js` | Block building system and starter outpost |
| `src/particles.js` | Glow particles and space dust |
| `src/audio.js` | Synthesized sound: engine, weapons, impacts, shields, interface, positional audio, voice limiter, adaptive music, volume settings |
| `src/ui/hud.js`, `src/ui/hud.css` | HUD: weapon groups, energy, target panel, lock reticle, damage arcs, 3D scanner, notices; shared panel and modal styles |
| `src/ui/icons.js` | Material sprites (SVG) and rendered part icons cached in IndexedDB |
| `src/ui/menus.js` | Pause menu, sound settings, start-screen showcase, interface sounds |
| `src/net.js`, `src/net.css` | Multiplayer: lobby, peer-to-peer sync, remote ships, chat |
| `src/systems/power.js` | Reactors, batteries, power pips per channel, brownout |
| `src/systems/power-ui.js` | Power panel: pips, presets and shield facing, by key or touch |
| `src/systems/shields.js`, `shield-material.js` | Hull-fitted shield ellipsoids, damage types, facing, collapse and reboot, force-field shader |
| `src/systems/forcefields.js` | Docking-bay curtains, the Force field outpost block, the outpost core bubble |
| `src/systems/nova.js` | `fx.nova(position, radius, duration)` shockwave |
| `src/systems/cosmic.js` | Rare star nova event and its exotic-matter field |
| `src/systems/legacy-adapter.js` | ShipRuntime stand-ins for the block ship and raiders |
| `src/parts/shields.js` | Shield generators S/M/L, capacitor bank, amplifier, deflector, point defense (`s-*` parts) |
| `src/pwa.js`, `public/sw.js`, `public/manifest.webmanifest` | Installable app: Home Screen icon, full screen, offline cache (the build writes the file list into `sw.js`, see `vite.config.js`). `node scripts/icons.mjs` redraws the icons |
| `src/quality.js` | Graphics tiers (low to ultra), automatic choice from device and GPU |
| `src/perf.js` | Frame timing, dynamic resolution, automatic tier drop, performance overlay, graphics setting |
| `src/merge.js` | Merges static meshes per material and instances blinking lights, to cut draw calls |
| `src/parts/api.js` | Ship parts contract: grid, rotations, materials, part definitions, render slots |
| `src/parts/materials.js` | Shared part materials: procedural panel, wear and decal textures per quality tier |
| `src/parts/kit.js` | Geometry kit for parts: chamfered hulls, hard-edged lathes, slabs, pipes, decals |
| `src/parts/catalog/` | The part catalog (cockpits, wings, engines, power, cargo, armour, utility, cosmetics) and example blueprints |
| `parts.html`, `src/parts/gallery.js` | Dev-only parts gallery: open `/parts.html` on the dev server (`?cat=engine`, `?view=sheet`, `?view=designs`) |
| `src/world/` | The universe layer: points of interest, planetesimals, wrecks, anomalies, scanner, economy, refining, contracts, unlocks and the station overlay (see below) |

## Ships and the shipyard

Every ship is built from parts on a 1.5 m grid (up to about 128 cells long and 4000 parts). Parts take any of 24 orientations and join only where their attachable faces touch; everything must connect to one cockpit. The shipyard checks this live: red parts are loose or overlapping, amber ones have a blocked exhaust or barrel.

- Build tools: Build (B), Erase (E), Paint (P), Select (S, drag a box). R / T / G rotate the part (Shift turns back), M toggles the X mirror (chiral parts such as wings swap to their twin), Ctrl+Z / Ctrl+Y undo and redo, Ctrl+C / Ctrl+V copy and paste a selection, F frames the ship. On touch screens: tap to place, drag to orbit, pinch to zoom, on-screen rotate buttons.
- Parts cost materials from your hold, refunded when removed; Cancel puts everything back. Locked parts show why (licence, data core or the station's yard tier). Salvaged weapon parts fit for free, and unbolted weapons go back on the rack as spare parts.
- Blueprints: save designs to the book (with thumbnails), load presets, or copy a share code (`SF2:...`) for friends. A design you cannot afford yet loads partially, growing out from the cockpit.
- Flight stats come from the live parts: thrust over mass gives acceleration and top speed, RCS torque over the moment of inertia gives turn rate, holds give cargo, shield parts and the hull base give shields. Each hit damages the part it strikes (armour shrugs off part of every hit); parts cut off from the cockpit break away as debris, and losing the cockpit loses the ship. Docking repairs everything.

## Interface
- **HUD:** credits and cargo top left, speed, shield, hull and power top right, the target panel top centre, weapon groups along the bottom, the scanner bottom right. On phones the HUD moves to the top edge so the thumb controls stay clear.
- **Scanner:** a tilted disc around your ship. Forward is up. Each contact stands on a stalk that shows how far above or below your plane it is. Red triangles are hostile, squares are stations, diamonds are loot and wrecks. The scale is compressed, so near contacts get more room. The outer ring is 4 km.
- **Sound settings:** open the controls card (H, or Esc then Controls & settings) for master, music, effects and interface volume. Settings save in this browser.
- Motion is reduced when your system asks for reduced motion.

## Universe and economy
Materials (one list, `MATERIALS` in `src/parts/api.js`): ores (iron, copper, ice, titanium, crystal, iridium), gas and exotic (helium-3, exotic matter) and components (alloy plates, circuits, optics, power cores).

Where things come from:
- **Asteroids** near the stations give the five common ores. **Iridium** rocks only appear in the deep belt, 3.5 km and more from Haven Ring.
- **Helium-3** sits in gas pockets inside some ice rocks, and in most of the ice in **Kessa's rings**. Hold the beam on a pocket to siphon it slowly; the rock is untouched until the pocket is empty. The target readout says when a rock has a pocket.
- **Planetesimals** (`src/world/planetesimals.js`): four slowly tumbling bodies 200 to 330 m across with glowing deposit veins (iron, copper, titanium, crystal, iridium, ice and helium-3 vents). Veins are rich and mine faster than rocks; mined veins visibly darken and sink.
- **Derelict wrecks** (`src/world/wrecks.js`): twelve procedurally assembled hulks with cargo containers (components, rare ores) and, on nine of them, a blueprint data core. Fly next to a container and hold G.
- **Anomalies** (`src/world/anomalies.js`): The Hollow Choir (a rift) and Cinder Veil (a nova remnant). Exotic shards orbit them; each has a cache with a capital data core. Radiation drains shields near the centre, then hull. A **nova flare** lights up one of five sites every 30 minutes (wall clock, so friends see the same one) with fresh exotic shards.
- **Scanner** (N): discovered sites are saved and marked; deposits nearby (iridium, crystal, gas pockets, planetesimal veins) are marked for 30 seconds.
- **Raider pods** and the loot tables live in `src/world/loot.js` (`rollLoot(LOOT.raider, rng, depth)`).

Stations (`src/stations.js`, `src/world/economy.js`): every station buys and sells every material. Prices follow stock: selling a lot lowers the price, buying raises it, and stock drifts back over about eight minutes. Stations sell at 25% over what they pay. Each station has specialities (cheap products, better prices for what it wants), and market events (shortages and gluts) move prices every few minutes. The station overlay has six tabs: Market, Supplies, Refinery, Contracts, Upgrades and Shipyard.

| Station | Pays well for | Makes | Refinery | Yard tier |
|---|---|---|---|---|
| Haven Ring | fair for everything | plates | plates | 2 |
| Forge Spire | iron, copper, titanium, iridium | plates | plates, circuits | 3 |
| Ice Harbor | ice, helium-3 | optics | optics, plates | 2 |
| Prism Exchange | crystal, exotic | circuits, optics, data cores (tier 2 and 3) | circuits, optics | 2 |
| Anvil Yards | iridium, helium-3, plates, circuits | power cores | cores, plates | 4 (capital) |

Refining (queue for a small fee, or rush instantly for four times the fee): 3 iron + 1 titanium → 2 plates; 3 copper + 1 crystal → 2 circuits; 2 crystal + 2 ice → 2 optics; 2 iridium + 2 helium-3 + 1 exotic → 4 power cores.

Contracts: each station posts three (delivery, bounty, salvage recovery, survey). Hold up to four. Delivery is turned in at the issuing station; the others pay out when complete. Better contracts pay a data core.

Unlocks (`src/world/unlocks.js`): `core-*` parts are always available. Other parts need a licence for their tier (tier 2: 2,500 cr; tier 3: 9,000 cr + 20 plates + 12 circuits; capital: 30,000 cr + 8 power cores + 4 exotic, at Anvil Yards), and weapon (`w-*`), shield (`s-*`), tier 3+ engine and power, and tier 4 parts also need the matching data core. Each station's yard builds up to its yard tier. To gate a new family, add a rule to `DATA_CORES`; to gate one part, add it to `PART_CORES` (or call `unlocks.requireCore(partId, coreId)`). Open the game with `?unlockall` to unlock everything while testing.

## Combat
Weapons are ship parts: fit them in the shipyard. Every weapon belongs to a group: **1 guns** (fixed guns converge on the crosshair; turrets track the locked or nearest raider in their arc), **2 ordnance** (missiles, torpedoes), **3 mining beam**, **4 capital**. Guns heat up and lock out when overheated until they cool; weapons draw on the ship's power for each shot; missiles and torpedoes carry ammo that is refilled when you dock. A lead marker shows where to aim at the selected target; the bracket fills while a missile lock builds.

| Weapon | Part | Tier | Damage | Behaviour |
|---|---|---|---|---|
| Mining beam | `w-mining-beam` (and the hull's mining laser) | 1 | energy, 22/s on rock | Continuous. Mines ore; burns hulls for 60% at short range |
| Pulse laser | `w-pulse`, `w-pulse-t` turret | 1 / 2 | energy 8 x 5/s | Rapid bolts, strong against shields |
| Autocannon | `w-autocannon`, `w-autocannon-t` turret | 1 / 2 | kinetic 6 x 9/s | Tracers, strong against hulls, almost no power |
| Railgun | `w-railgun` | 3 | kinetic 120 | Hold to charge 0.9 s; the slug pierces up to 3 ships and swats missiles |
| Missile pod | `w-missile-pod` | 2 | explosive 30, 12 m blast | 12 homing missiles, need a lock to home |
| Torpedo tube | `w-torpedo` | 3 | explosive 260, 40 m blast | 3 slow guided torpedoes, can be shot down |
| Flak turret | `w-flak` | 2 | kinetic 5, 14 m blast | Point defense: shoots down incoming missiles and torpedoes on its own |
| Plasma cannon | `w-plasma` | 3 | energy 34, 6 m splash | Slow heavy globs |
| Nova charge | `w-nova` | 4 | explosive 900, 520 m shockwave | Capital weapon: 3.5 s charge, a slow orb that detonates into an expanding shockwave that hits every raider, destroys ordnance and clears the asteroids it sweeps. 40 s cooldown |

Damage types: **energy** is strong against shields and weak against armor, **kinetic** the reverse, **explosive** hits hulls hardest and splashes. Armor takes a flat amount off every hull hit, so rapid-fire guns suffer most against heavy hulls.

## Raiders
Each station keeps a 1 km safe zone. Beyond it, raider wings spawn, and they get bigger and heavier the farther you are from Haven Ring. Your shield recharges after a few seconds out of fire. Docking repairs your hull and rearms your missiles. If your ship is destroyed you lose your cargo and respawn near Haven Ring.

| Raider | Role |
|---|---|
| Interceptor | Fast dogfighter: chases your tail, breaks off when it overshoots, jinks under fire |
| Gunship | Armored, shielded brawler with two cannon turrets; holds the middle distance and circles |
| Bomber | Fires torpedoes at you, or at your outpost when you are near it; turns away after each run |
| Missile boat | Keeps its distance and fires homing missile pairs; backs off when you close in |
| Carrier (rare) | Capital ship deep in the belt: launches interceptors from its hangar, flak and cannon turrets on every side |

Raiders steer around asteroids, keep apart from each other, flank, and retreat to recharge when badly damaged. Destroyed raiders break apart into burning debris and leave a salvage pod (credits, ore, components; sometimes a weapon part, shown as a violet pod). Near a station's safe zone you meet single interceptors that the starter ship can handle; gunship wings need a better ship (`npm run balance` prints the numbers).

## Power and shields
Your reactor's output is split over three channels, engines, weapons and shields, in six pips (0 to 4 per channel). More pips mean more effect: a channel's level is 0.5 + 0.25 × pips, so 2 pips is normal, 4 is 150 % and 0 is half. Engine pips scale thrust, shield pips scale recharge, weapon pips feed the guns. Each channel has its own capacitor, and spare output charges the battery (capacitor banks add storage). Ask for more than you make and the channel browns out: its panel button flashes red and its level drops until you shift pips or ease off. Presets set pips and shield facing together: Attack (4 weapons, front facing), Defence (4 shields, all round), Speed (4 engines, rear facing), Balanced.

Shields wrap the hull in a fitted ellipsoid. Energy bolts are absorbed in full; kinetic rounds push 25 % through to the hull; explosions cost the shield 35 % extra (a point-defense projector removes part of that). Facing a shield front makes hits on the nose up to 50 % cheaper (more with a directional deflector) and hits from behind dearer. Shields recharge 3 s after the last hit. When one collapses it reboots after about 7 s at 30 % charge; capacitor banks speed that up. Raiders carry light shields too.

Outposts: the **Force field** block (1 crystal, 2 ice) is a translucent energy panel ships fly through. Your outpost core projects a bubble that stops raider bolts. Station docking bays are covered by energy curtains that ripple as you pass.

### Cosmic nova and exotic fields
Every half hour or so a distant star goes nova: it flares in the sky, and soon after a field of exotic-matter rocks condenses somewhere near you for four minutes. Their radiation drains shields, so keep your distance or charge through fast. Systems that own the universe can hook in (`createCosmic` in `src/systems/cosmic.js`):
- `cosmic.setExoticSpawner(fn)`: `fn({ center, radius, duration })` returns `{ hazards: [{ pos, r }], remove() }` to spawn your own field (for example mineable rocks); return `null` to use the built-in one. Radiation follows `hazards`.
- `cosmic.spawnExoticField(center, { radius, duration })`, `cosmic.trigger({ dir, fieldAt })`, `cosmic.exposure(pos)`, `cosmic.contacts()` and `cosmic.on(fn)` for `'nova'`, `'field'` and `'fieldEnd'`.

## Play with friends
Up to 8 pilots can share one sector. There is no game server: browsers connect directly to each other over WebRTC (PeerJS). The free PeerJS broker only introduces the players.

1. **Host:** type a pilot name on the start screen and press **Host game**. You get a 4-character room code such as `K7Q2`. Press **Invite** in the room panel to copy a link (if the browser blocks the clipboard, the link appears selected so you can copy it by hand).
2. **Join:** open the invite link (it ends in `#join-K7Q2` and fills in the code), or type the code and press **Join with code**.
3. Press **Enter** to chat. **Leave** in the room panel returns you to solo play.

How the shared world works:
- The host's outpost and mined-out asteroids are the shared world. Blocks anyone places or removes, and rocks anyone mines, change for everyone. Late joiners receive the current world.
- Credits, cargo and upgrades stay your own, in your own save. Joining a friend never overwrites your solo outpost: you get it back when you leave or when the host leaves.
- Raiders are local: each player's raiders hunt only that player and are not visible to others.
- Wrecks, planetesimals and anomalies come from a fixed world seed, so everyone shares the same sites. Mined veins and exotic shards, siphoned gas pockets and salvaged containers are shared too. The host decides who gets a salvage container when two pilots race for it.
- Weapon fire is shared: everyone sees everyone's shots. Friendly fire is off by default; the **Friendly fire** button in the room panel lets friends' shots damage your own ship (each player decides for themselves).

Weapon fire message (`net.js`): a guest sends `['f', w, ox, oy, oz, dx, dy, dz]`, where `w` is the index of the weapon in `WEAPON_IDS` (`src/combat/defs.js`), `o` the muzzle position in world metres and `d` the unit fire direction. The host checks it (integer weapon index in range, finite numbers, positions clamped to ±1e6, direction length 0.5–1.5, the muzzle within 400 m of the sender's ship, at most 30 per second with bursts of 40), draws it and relays `['f', pid, w, ox, oy, oz, dx, dy, dz]` to the other players. Receivers draw the shot; only when they turned friendly fire on can it damage them. Rocks broken by weapons sync through the existing rock message.
- The host relays everything, so the room closes when the host leaves. Guests then go back to solo play in their own world.

Some strict NATs (some mobile networks, corporate firewalls) block direct connections. Those players need a TURN relay: add one to `NET.iceServers` in `src/net.js`, for example `{ urls: 'turn:turn.example.com:3478', username: 'user', credential: 'secret' }`. Free and paid TURN services exist, or you can run `coturn` yourself.

For local development, run your own broker with `npm run peer` and open the game with `?broker=127.0.0.1:9000` (the format is `host[:port][/path]`). Invite links keep that parameter.

## Deploy
`npm run build` produces a fully static `dist/` that works from any subpath.

- **GitHub Pages:** the workflow in `.github/workflows/deploy.yml` builds and deploys on every push to `main` (or by hand from the Actions tab). Pages needs a public repository or a paid plan. Enable it once under Settings → Pages → Source: GitHub Actions.
- **itch.io:** run `npm run zip`, create a project with kind "HTML", upload `starforge-web.zip` and tick "This file will be played in the browser".
- **Netlify Drop:** run `npm run build` and drag the `dist/` folder onto app.netlify.com/drop.

## Network messages
All messages are JSON arrays `[type, ...]`, validated and rate limited by the receiver.

| Type | Direction | Payload | Meaning |
|---|---|---|---|
| `wv` | both | `key, fraction` | A shared-world value went down (lower-only). Keys: `pv:<body>:<vein>`, `ax:<site>:<shard>`, `gp:<rock id>`, `wc:<site>:<container>` (0 = looted, host to guests only) |
| `wc` | guest → host | `key` | Claim a salvage container |
| `wg` | host → guest | `key, 1 or 0` | Claim granted or refused |
| `ww` | host → joining guest | `[[key, fraction], ...]` | Shared-world values at join time, sent before `wend` |
