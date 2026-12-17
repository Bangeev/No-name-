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
| F | Dock at a nearby station |
| V | Chase or cockpit camera |
| H / M | Controls / mute |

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
| `src/pirates.js` | Raider AI, blaster bolts, explosions and loot pods |
| `src/build.js` | Block building system and starter outpost |
| `src/particles.js` | Glow particles and space dust |
| `src/audio.js` | Synthesized engine, laser and ambient sound |

## Raiders
Each station keeps a 1 km safe zone. Beyond it, raider wings spawn, and they get bigger the farther you are from Haven Ring. Your shield recharges after a few seconds out of fire. Docking repairs your hull. If your ship is destroyed you lose your cargo and respawn near Haven Ring. Buy the Shields upgrade at any station.
