# Starforge

An open-world 3D space game that runs in the browser. Fly between space stations, mine asteroids for five materials, trade, upgrade your ship and build your own outpost block by block. Raider wings hunt the deep belt: shoot them with the mining laser and collect their cargo pods.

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
| Left click | Mining laser (also damages raiders) |
| B | Build mode (1–6 pick block, click place, right click remove, wheel distance) |
| F | Dock at a nearby station (the station menu opens the Shipyard) |
| V | Chase or cockpit camera |
| H / M | Controls and settings / mute |
| Esc | Pause menu (leaves build mode or the station first) |
| H / M | Controls (with the graphics setting) / mute |
| ` (backquote) | Performance overlay: frame rate, frame time, draw calls |

## Code map
| File | What it does |
|---|---|
| `src/main.js` | Game loop, flight, mining, docking, market, saving, HUD |
| `src/sky.js` | Nebula baked once into a cube map, realtime stars and sun, PMREM environment for reflections |
| `src/post.js` | Post-processing per quality tier: bloom, MSAA or FXAA, ACES grade, sun flare, grain |
| `src/fx.js` | Laser beam, impact flare, explosion shockwaves, shield hits, warp streaks |
| `src/planets.js` | Planet textures, atmospheres, rings |
| `src/asteroids.js` | Chunked, endless asteroid field and ore types |
| `src/stations.js` | The four stations and their prices |
| `src/ship.js` | Player ship and traffic drones |
| `src/shipdesign.js` | Ship blocks, blueprint encoding, stats, validation and merged-mesh generation |
| `src/shipyard.js` | Shipyard: the voxel editor for your ship, opened while docked |
| `src/pirates.js` | Raider AI, blaster bolts, explosions and loot pods |
| `src/build.js` | Block building system and starter outpost |
| `src/particles.js` | Glow particles and space dust |
| `src/audio.js` | Synthesized sound: engine, weapons, impacts, shields, interface, positional audio, voice limiter, adaptive music, volume settings |
| `src/ui/hud.js`, `src/ui/hud.css` | HUD: weapon groups, energy, target panel, lock reticle, damage arcs, 3D scanner, notices; shared panel and modal styles |
| `src/ui/icons.js` | Material sprites (SVG) and rendered part icons cached in IndexedDB |
| `src/ui/menus.js` | Pause menu, sound settings, start-screen showcase, interface sounds |
| `src/net.js`, `src/net.css` | Multiplayer: lobby, peer-to-peer sync, remote ships, chat |

## Interface
- **HUD:** credits and cargo top left, speed, shield, hull and power top right, the target panel top centre, weapon groups along the bottom, the scanner bottom right. On phones the HUD moves to the top edge so the thumb controls stay clear.
- **Scanner:** a tilted disc around your ship. Forward is up. Each contact stands on a stalk that shows how far above or below your plane it is. Red triangles are hostile, squares are stations, diamonds are loot and wrecks. The scale is compressed, so near contacts get more room. The outer ring is 4 km.
- **Sound settings:** open the controls card (H, or Esc then Controls & settings) for master, music, effects and interface volume. Settings save in this browser.
- Motion is reduced when your system asks for reduced motion.
| `src/audio.js` | Synthesized engine, laser and ambient sound |
| `src/quality.js` | Graphics tiers (low to ultra), automatic choice from device and GPU |
| `src/perf.js` | Frame timing, dynamic resolution, automatic tier drop, performance overlay, graphics setting |
| `src/merge.js` | Merges static meshes per material and instances blinking lights, to cut draw calls |

## Raiders
Each station keeps a 1 km safe zone. Beyond it, raider wings spawn, and they get bigger the farther you are from Haven Ring. Your shield recharges after a few seconds out of fire. Docking repairs your hull. If your ship is destroyed you lose your cargo and respawn near Haven Ring. Buy the Shields upgrade at any station.

## Play with friends
Up to 8 pilots can share one sector. There is no game server: browsers connect directly to each other over WebRTC (PeerJS). The free PeerJS broker only introduces the players.

1. **Host:** type a pilot name on the start screen and press **Host game**. You get a 4-character room code such as `K7Q2`. Press **Invite** in the room panel to copy a link (if the browser blocks the clipboard, the link appears selected so you can copy it by hand).
2. **Join:** open the invite link (it ends in `#join-K7Q2` and fills in the code), or type the code and press **Join with code**.
3. Press **Enter** to chat. **Leave** in the room panel returns you to solo play.

How the shared world works:
- The host's outpost and mined-out asteroids are the shared world. Blocks anyone places or removes, and rocks anyone mines, change for everyone. Late joiners receive the current world.
- Credits, cargo and upgrades stay your own, in your own save. Joining a friend never overwrites your solo outpost: you get it back when you leave or when the host leaves.
- Raiders are local: each player's raiders hunt only that player and are not visible to others.
- The host relays everything, so the room closes when the host leaves. Guests then go back to solo play in their own world.

Some strict NATs (some mobile networks, corporate firewalls) block direct connections. Those players need a TURN relay: add one to `NET.iceServers` in `src/net.js`, for example `{ urls: 'turn:turn.example.com:3478', username: 'user', credential: 'secret' }`. Free and paid TURN services exist, or you can run `coturn` yourself.

For local development, run your own broker with `npm run peer` and open the game with `?broker=127.0.0.1:9000` (the format is `host[:port][/path]`). Invite links keep that parameter.

## Deploy
`npm run build` produces a fully static `dist/` that works from any subpath.

- **GitHub Pages:** the workflow in `.github/workflows/deploy.yml` builds and deploys on every push to `main` (or by hand from the Actions tab). Pages needs a public repository or a paid plan. Enable it once under Settings → Pages → Source: GitHub Actions.
- **itch.io:** run `npm run zip`, create a project with kind "HTML", upload `starforge-web.zip` and tick "This file will be played in the browser".
- **Netlify Drop:** run `npm run build` and drag the `dist/` folder onto app.netlify.com/drop.
