// HUD contract. Gameplay systems push state here; the UI module renders it. This stub does nothing;
// the UI owner replaces the bodies, keeping every export and signature. Calls must stay cheap:
// implementations write to the DOM only when values change.
export const hud = {
  // [{ key: '1', name: 'Autocannons', ammo?: number, heat: 0..1, ready: 0..1, active: bool }]
  weapons(groups) {},
  // power.state() shape: { gen, use, stored, capacity, alloc: {engines, weapons, shields} }
  energy(state) {},
  // { name, kind: 'raider'|'ship'|'rock'|'wreck'|'station', hull: 0..1, shield: 0..1, distance, hostile } or null
  target(info) {},
  // lock-on progress 0..1, or null when not locking
  lock(progress) {},
  // direction an attack came from, ship-local unit vector
  damageFrom(dir) {},
  // [{ pos: Vector3 world, kind, hostile, name }] for the scanner
  radar(contacts, shipPos, shipQuat) {},
  // short notice for pickups and events: kind '' | 'warn' | 'gold'
  notice(text, kind = '') {},
};
