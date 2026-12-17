// Turret aiming shared by the player's and raiders' turrets. A turret base frame has +Y as its
// mount normal and -Z as the head's rest direction. The head yaws about Y and pitches about X,
// limited to `arc` degrees from the normal, at `turn` degrees per second.
import * as THREE from 'three';

const _q = new THREE.Quaternion(), _d = new THREE.Vector3(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const DEG = Math.PI / 180;

// Base frame quaternion (ship-local) for a mount with normal `up` and rest direction `dir`.
export function baseFrame(up, dir) {
  const y = new THREE.Vector3().copy(up).normalize();
  const z = new THREE.Vector3().copy(dir).multiplyScalar(-1);
  z.addScaledVector(y, -z.dot(y));
  if (z.lengthSq() < 1e-6) z.set(0, 0, 1).addScaledVector(y, -y.z);
  z.normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/**
 * Turns state {yaw, pitch} toward a world direction. frameQ: world quaternion of the base frame.
 * Returns the angle (radians) between the barrel and the wanted direction, or Infinity when the
 * direction is outside the arc. head (optional) gets its rotation set.
 */
export function aimTurret(state, frameQ, wantWorld, arcDeg, turnDeg, dt, head) {
  _d.copy(wantWorld).applyQuaternion(_q.copy(frameQ).invert());
  const fromUp = Math.acos(THREE.MathUtils.clamp(_d.y, -1, 1));
  const inArc = fromUp <= arcDeg * DEG + 0.02;
  let yaw = Math.atan2(-_d.x, -_d.z), pitch = Math.asin(THREE.MathUtils.clamp(_d.y, -1, 1));
  if (!inArc) pitch = Math.max(pitch, (90 - arcDeg) * DEG);
  const step = turnDeg * DEG * dt;
  let dy = yaw - state.yaw;
  dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  state.yaw += THREE.MathUtils.clamp(dy, -step, step);
  state.pitch += THREE.MathUtils.clamp(pitch - state.pitch, -step, step);
  if (head) head.rotation.set(state.pitch, state.yaw, 0, 'YXZ');
  if (!inArc) return Infinity;
  const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw), cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
  const bx = -cp * sy, by = sp, bz = -cp * cy;
  return Math.acos(THREE.MathUtils.clamp(bx * _d.x + by * _d.y + bz * _d.z, -1, 1));
}

// World direction of the barrel and muzzle point. pivot: world position of the head pivot.
export function turretMuzzle(state, frameQ, pivot, muzzle, outPos, outDir) {
  _e.set(state.pitch, state.yaw, 0, 'YXZ');
  _q.setFromEuler(_e).premultiply(frameQ);
  outDir.set(0, 0, -1).applyQuaternion(_q);
  outPos.set(muzzle[0], muzzle[1], muzzle[2]).applyQuaternion(_q).add(pivot);
}
