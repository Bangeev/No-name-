// Energy contract. Weapons, shields and engines draw from channels. This default implementation
// grants everything; the shields/power system replaces the body, keeping these exports.
export const CHANNELS = ['engines', 'weapons', 'shields'];

export const power = {
  // Request `amount` energy units for a channel this frame; returns the amount granted (0..amount).
  draw(channel, amount) { return amount; },
  // Effectiveness multiplier for a channel, 0..1.5 (distribution pips can push above 1).
  level(channel) { return 1; },
  // Called once per frame by the game loop.
  update(dt, ship) {},
  // Snapshot for the HUD: { gen, use, stored, capacity, alloc: {engines, weapons, shields} }.
  state() { return { gen: 0, use: 0, stored: 0, capacity: 0, alloc: { engines: 1, weapons: 1, shields: 1 } }; },
};
