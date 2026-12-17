import * as THREE from 'three';

const vert = `attribute float aSize; attribute vec3 aColor; attribute float aAlpha; uniform float uScale;
varying vec3 vC; varying float vA;
void main(){ vC = aColor; vA = aAlpha; vec4 mv = modelViewMatrix*vec4(position,1.0);
  gl_PointSize = aAlpha > 0.0 ? aSize * uScale / max(-mv.z, 0.1) : 0.0; gl_Position = projectionMatrix*mv; }`;
const frag = `varying vec3 vC; varying float vA;
void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d) * vA; gl_FragColor = vec4(vC*a, a); }`;

// Additive glowing particles: engine exhaust, mining sparks, ore flying to the ship.
// [perf] Slots are a ring written in emit order, so live particles sit in the window of the last
// emitted ones. update() walks only that window and uploads only its range of the buffers.
export class Particles {
  constructor(scene, max = 5000) {
    this.max = max; this.i = 0;
    this.n = 0; this.tail = 0; this.upN = 0; // emitted count, oldest possibly-live, emitted at last upload
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3); this.size = new Float32Array(max); this.alpha = new Float32Array(max);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max); this.drag = new Float32Array(max);
    const g = this.geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aColor', this.aCol);
    g.setAttribute('aSize', this.aSize); g.setAttribute('aAlpha', this.aAlpha);
    g.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({ uniforms: { uScale: { value: 500 } }, vertexShader: vert, fragmentShader: frag,
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  setScale(h, fov) { this.mat.uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2)); }
  emit(p, v, c, size, life, drag = 0) {
    const i = this.i; this.i = (i + 1) % this.max; this.n++;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x; this.vel[i * 3 + 1] = v.y; this.vel[i * 3 + 2] = v.z;
    this.col[i * 3] = c.r; this.col[i * 3 + 1] = c.g; this.col[i * 3 + 2] = c.b;
    this.size[i] = size; this.life[i] = this.maxLife[i] = life; this.drag[i] = drag; this.alpha[i] = 1;
  }
  // mark slots [a, b) of the ring (as emit counters) for upload on the given attributes
  range(a, b, attrs) {
    if (b <= a) return;
    const M = this.max, s = a % M, e = s + (b - a);
    for (const at of attrs) {
      const k = at.itemSize;
      if (e <= M) at.addUpdateRange(s * k, (e - s) * k);
      else { at.addUpdateRange(s * k, (M - s) * k); at.addUpdateRange(0, (e - M) * k); }
      at.needsUpdate = true;
    }
  }
  update(dt) {
    const M = this.max, n = this.n;
    if (n - this.tail > M) this.tail = n - M;
    if (n - this.upN > M) this.upN = n - M;
    const t0 = this.tail;
    for (let c = t0; c < n; c++) {
      const i = c % M;
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      const k = Math.exp(-this.drag[i] * dt);
      const j = i * 3;
      this.vel[j] *= k; this.vel[j + 1] *= k; this.vel[j + 2] *= k;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      this.alpha[i] = this.life[i] / this.maxLife[i];
    }
    this.range(t0, n, [this.aPos, this.aAlpha]);  // window, including particles that died this frame
    this.range(Math.max(this.upN, t0), n, [this.aCol, this.aSize]); // newly emitted only
    this.upN = n;
    while (this.tail < n && this.life[this.tail % M] <= 0) this.tail++;
    // draw only the slots that can be live
    const s = this.tail % M, len = n - this.tail;
    if (s + len <= M) this.geo.setDrawRange(s, len); else this.geo.setDrawRange(0, M);
  }
}

// Space dust that wraps around the camera, so motion reads at any speed.
// [perf] The wrap runs in the vertex shader; the buffer is uploaded once.
export class Dust {
  constructor(scene, n = 1400, box = 360) {
    this.box = box;
    this.arr = new Float32Array(n * 3);
    for (let i = 0; i < this.arr.length; i++) this.arr[i] = (Math.random() - 0.5) * box;
    const g = new THREE.BufferGeometry();
    this.attr = new THREE.BufferAttribute(this.arr, 3);
    g.setAttribute('position', this.attr);
    const mat = new THREE.PointsMaterial({ color: 0x9fb4d8, size: 0.7, transparent: true, opacity: 0.55, depthWrite: false });
    this.cam = { value: new THREE.Vector3() };
    mat.onBeforeCompile = sh => {
      sh.uniforms.uCam = this.cam; sh.uniforms.uBox = { value: box };
      sh.vertexShader = 'uniform vec3 uCam; uniform float uBox;\n' + sh.vertexShader.replace('#include <begin_vertex>',
        'vec3 transformed = uCam + mod(position - uCam + 0.5 * uBox, uBox) - 0.5 * uBox;');
    };
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  update(cam) { this.cam.value.copy(cam); }
}
