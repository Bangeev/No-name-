import * as THREE from 'three';
import { quality } from './quality.js';
export const SUN_DIR = new THREE.Vector3(-0.55, 0.32, -0.77).normalize();
// A distant spiral galaxy, baked into the nebula.
const GALAXY_DIR = new THREE.Vector3(0.42, 0.5, -0.76).normalize();

// ---------- baked nebula (rendered once into a cube map) ----------
const NOISE = /* glsl */`
float hash(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
float noise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f*f*f*(f*(f*6.0-15.0)+10.0);
  return mix(mix(mix(hash(i), hash(i+vec3(1,0,0)), f.x), mix(hash(i+vec3(0,1,0)), hash(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i+vec3(0,0,1)), hash(i+vec3(1,0,1)), f.x), mix(hash(i+vec3(0,1,1)), hash(i+vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p, int oct){ float v = 0.0, a = 0.5, n = 0.0; for(int i=0;i<9;i++){ if(i>=oct) break; v += a*noise(p); n += a; p = p*2.02 + vec3(1.7,9.2,3.1); a *= 0.5; } return v/n; }
float ridged(vec3 p, int oct){ float v = 0.0, a = 0.5, n = 0.0; for(int i=0;i<7;i++){ if(i>=oct) break; v += a*(1.0-abs(noise(p)*2.0-1.0)); n += a; p = p*2.07 + vec3(4.1,1.3,7.7); a *= 0.5; } return v/n; }
`;
const bakeVert = /* glsl */`varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const bakeFrag = /* glsl */`
uniform vec3 galaxyDir;
varying vec3 vDir;
${NOISE}
vec3 galaxy(vec3 d){
  float c = dot(d, galaxyDir);
  if(c < 0.97) return vec3(0.0);
  vec3 u = normalize(cross(galaxyDir, vec3(0.0,1.0,0.0))), v = cross(u, galaxyDir);
  vec2 p = vec2(dot(d,u), dot(d,v)) / 0.06;                     // ~3.4 degrees per unit
  float ca = cos(0.6), sa = sin(0.6);
  p = mat2(ca,-sa,sa,ca)*p; p.y /= 0.42;                         // tilt and incline the disc
  float r = length(p), th = atan(p.y, p.x);
  float arms = 0.5 + 0.5*cos(2.0*(th - 2.6*log(r+0.05)));
  arms = pow(arms, 2.5) * (0.6 + 0.4*noise(vec3(p*9.0, 1.0)));
  float disc = exp(-r*3.2);
  float core = exp(-r*r*60.0);
  float dust = 1.0 - 0.55*smoothstep(0.45,0.8,noise(vec3(p*14.0,3.0)))*smoothstep(0.08,0.3,r)*exp(-r*2.0);
  vec3 col = vec3(0.55,0.7,1.0)*disc*arms*0.55*dust + vec3(1.0,0.82,0.6)*(core*1.6 + disc*0.18);
  return col * smoothstep(0.97, 0.985, c) * 0.9;
}
void main(){
  vec3 d = normalize(vDir);
  vec3 q = vec3(fbm(d*1.6, 5), fbm(d*1.6 + vec3(5.2,1.3,2.8), 5), fbm(d*1.6 + vec3(9.1,4.7,7.3), 5));
  vec3 w = d*2.2 + (q - 0.5)*2.2;
  float n = fbm(w + vec3(3.1,1.7,0.0), 7);
  float n2 = fbm(w*2.1 + vec3(n*1.8), 7);
  // galactic band: a warped great circle carries most of the gas and dust
  float h = d.y + 0.3*d.x + (n-0.5)*0.8;
  float band = exp(-h*h*5.5);
  float wide = exp(-h*h*1.6);
  vec3 base = mix(vec3(0.010,0.008,0.030), vec3(0.020,0.012,0.045), wide);
  vec3 neb = mix(vec3(0.05,0.03,0.13), vec3(0.34,0.09,0.42), smoothstep(0.35,0.78,n2));      // violet / magenta
  neb = mix(neb, vec3(0.04,0.32,0.44), smoothstep(0.48,0.82,n)*0.85);                      // teal oxygen clouds
  neb = mix(neb, vec3(0.55,0.10,0.18), smoothstep(0.62,0.9,q.y*n2*1.6)*0.6);              // red hydrogen knots
  float hot = pow(smoothstep(0.55,0.95,n2*n*1.75), 2.0);
  neb += vec3(1.0,0.45,0.25)*hot*0.6;                                                       // warm bright rims
  float dens = smoothstep(0.3, 0.72, n);
  vec3 col = base + neb*(band*0.68*mix(0.22, 1.0, dens) + wide*0.05 + 0.015);
  // unresolved star clouds along the band
  float sc = fbm(d*7.0 + q, 4);
  col += vec3(0.75,0.7,0.85)*pow(smoothstep(0.45,0.9,sc), 2.0)*band*0.06;
  // dark dust lanes (ridged filaments) cut through the brightest part
  float lanes = ridged(d*5.0 + q*1.5, 6);
  col *= 1.0 - smoothstep(0.62,0.9,lanes)*band*0.82;
  col *= mix(1.0, smoothstep(0.25,0.62,fbm(d*11.0 + q*2.0, 5)), band*0.55);
  col += galaxy(d);
  // encode: sqrt(col/4) with dithering, decoded in the sky shader
  vec3 e = sqrt(clamp(col*0.25, 0.0, 1.0));
  e += (hash(d*917.0) - 0.5)/255.0;
  gl_FragColor = vec4(e, 1.0);
}`;

// ---------- realtime sky: baked nebula + crisp stars + sun ----------
const vert = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pin to the far plane
}`;
const frag = /* glsl */`
uniform vec3 sunDir;
uniform samplerCube tNeb;
uniform float uBaked, uTime;
varying vec3 vDir;
float h1(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
// One star per cell of a 3D grid; size measured in pixels so stars stay crisp and stable at any resolution.
vec3 stars(vec3 d, float scale, float th, float gain){
  vec3 p = d*scale; vec3 c = floor(p); float h = h1(c);
  if(h < th) return vec3(0.0);
  vec3 o = vec3(h1(c+11.1), h1(c+23.7), h1(c+37.3))*0.6+0.2;
  float px = max(length(fwidth(p))*0.6, 1e-4);                 // cell units per pixel
  float dist = length(fract(p) - o) / px;                       // distance in pixels
  float b = (h-th)/(1.0-th);
  float t = h1(c+5.0);
  vec3 col = t < 0.15 ? vec3(1.0,0.62,0.4) : t < 0.35 ? vec3(1.0,0.86,0.68) : t < 0.8 ? vec3(0.95,0.96,1.0) : vec3(0.62,0.76,1.0);
  float size = 0.5 + 0.75*b*b;                                  // pixel radius
  float tw = 1.0;
#ifdef TWINKLE
  tw = 1.0 + 0.45*b*sin(uTime*(2.0+6.0*h1(c+7.0)) + 6.283*t);
#endif
  return col * exp(-dist*dist/(size*size)) * (0.07 + 1.9*b*b*b*b) * gain * tw;
}
void main(){
  vec3 d = normalize(vDir);
  vec3 e = textureCube(tNeb, d).rgb;
  vec3 col = e*e*4.0*uBaked;
  float band = exp(-pow((d.y + 0.3*d.x)*2.2, 2.0));
  col += stars(d, 170.0, 0.972, 1.0);
  col += stars(d, 380.0, 0.986, 0.7);
#if STAR_LAYERS > 2
  col += stars(d, 760.0, 0.993 - band*0.008, 0.35 + band*0.35);
#endif
  float sd = max(dot(d, sunDir), 0.0);
  float disc = smoothstep(0.99972, 0.99982, sd);
  col += vec3(1.0,0.93,0.82)*disc*40.0;
  col += vec3(1.0,0.72,0.45)*(pow(sd, 1400.0)*6.0 + pow(sd, 160.0)*0.7) + vec3(1.0,0.55,0.3)*pow(sd, 12.0)*0.07;
  gl_FragColor = vec4(col, 1.0);
}`;

const envFrag = /* glsl */`
uniform vec3 sunDir; uniform samplerCube tNeb; varying vec3 vDir;
void main(){ vec3 d = normalize(vDir); vec3 e = textureCube(tNeb, d).rgb;
  float sd = max(dot(d, sunDir), 0.0);
  gl_FragColor = vec4(e*e*4.0*1.25 + vec3(1.0,0.8,0.6)*(pow(sd, 60.0)*5.0 + pow(sd, 6.0)*0.25), 1.0); }`;

let skyMesh = null;
export function createSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { sunDir: { value: SUN_DIR }, tNeb: { value: null }, uBaked: { value: 0 }, uTime: { value: 0 } },
    vertexShader: vert, fragmentShader: frag,
    side: THREE.BackSide, depthWrite: false,
  });
  const setDefines = () => { mat.defines = { STAR_LAYERS: quality.level > 0 ? 3 : 2, ...(quality.level > 0 ? { TWINKLE: '' } : {}) }; mat.needsUpdate = true; };
  setDefines(); quality.onChange(setDefines);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.onBeforeRender = () => { mat.uniforms.uTime.value = performance.now() / 1000; };
  skyMesh = mesh;
  return mesh;
}

// Bakes the nebula into a cube map (once per size) and builds a PMREM environment from it so metal hulls,
// stations and rocks reflect the sky. Re-runs only when the quality tier crosses a size boundary.
export function bakeSky(renderer, scene) {
  let cubeRT = null, envRT = null, size = 0;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const hemi = scene.children.find(o => o.isHemisphereLight);
  const hemiBase = hemi ? hemi.intensity : 0;
  const bakeMat = new THREE.ShaderMaterial({ uniforms: { galaxyDir: { value: GALAXY_DIR } }, vertexShader: bakeVert, fragmentShader: bakeFrag, side: THREE.BackSide, depthTest: false, depthWrite: false });
  const envMat = new THREE.ShaderMaterial({ uniforms: { sunDir: { value: SUN_DIR }, tNeb: { value: null } }, vertexShader: bakeVert, fragmentShader: envFrag, side: THREE.BackSide, depthTest: false, depthWrite: false });
  const box = new THREE.BoxGeometry(10, 10, 10);
  const apply = () => {
    const want = [512, 1024, 1024, 1536][quality.level];
    if (want !== size) {
      size = want;
      const rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.UnsignedByteType, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
      const s = new THREE.Scene(); s.add(new THREE.Mesh(box, bakeMat));
      const cam = new THREE.CubeCamera(0.1, 100, rt);
      const old = renderer.getRenderTarget();
      cam.update(renderer, s);
      renderer.setRenderTarget(old);
      cubeRT?.dispose(); cubeRT = rt;
      if (skyMesh) { skyMesh.material.uniforms.tNeb.value = rt.texture; skyMesh.material.uniforms.uBaked.value = 1; }
      envMat.uniforms.tNeb.value = rt.texture;
      envRT?.dispose(); envRT = null;
    }
    // Environment reflections from medium up; phones keep the cheaper hemisphere-only lighting.
    if (quality.level > 0) {
      if (!envRT) { const s = new THREE.Scene(); s.add(new THREE.Mesh(box, envMat)); envRT = pmrem.fromScene(s, 0, 0.1, 100); }
      scene.environment = envRT.texture;
      scene.environmentIntensity = 1;
      if (hemi) hemi.intensity = hemiBase * 0.55;
    } else {
      scene.environment = null;
      if (hemi) hemi.intensity = hemiBase;
    }
  };
  apply();
  quality.onChange(apply);
}
