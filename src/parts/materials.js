// Shared materials for the part render slots (see SLOTS in api.js). Ships merge geometry per slot,
// so every part of every ship shares these few materials. The parts-art owner replaces the bodies
// (procedural textures, wear, decals) keeping these exports.
import * as THREE from 'three';

let mats = null;
export function getSlotMaterials() {
  if (mats) return mats;
  mats = {
    paint: new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, metalness: 0.45, roughness: 0.45 }),
    metal: new THREE.MeshStandardMaterial({ color: '#9aa3ae', metalness: 0.9, roughness: 0.3 }),
    dark: new THREE.MeshStandardMaterial({ color: '#2a303a', metalness: 0.7, roughness: 0.5 }),
    trim: new THREE.MeshStandardMaterial({ color: '#d9a441', metalness: 0.6, roughness: 0.35 }),
    glass: new THREE.MeshStandardMaterial({ color: '#0b1b2c', metalness: 0.9, roughness: 0.08, emissive: '#1aa3ff', emissiveIntensity: 0.35 }),
    glow: new THREE.MeshBasicMaterial({ color: '#ffffff', vertexColors: true }),
  };
  return mats;
}

// Box-projected UVs (1 unit = 1 m of texture) for geometry that has none, so panel textures line up
// across parts. Mutates and returns the geometry.
export function boxUV(geo, scale = 1 / 1.5) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const [u, v] = ax >= ay && ax >= az ? [p.getZ(i), p.getY(i)] : ay >= az ? [p.getX(i), p.getZ(i)] : [p.getX(i), p.getY(i)];
    uv[i * 2] = u * scale; uv[i * 2 + 1] = v * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}
