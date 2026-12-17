import * as THREE from 'three';
export const SUN_DIR = new THREE.Vector3(-0.55, 0.32, -0.77).normalize();

const vert = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pin to the far plane
}`;
const frag = /* glsl */`
uniform vec3 sunDir;
varying vec3 vDir;
float hash(vec3 p){ p = fract(p*0.3183099 + 0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hash(i), hash(i+vec3(1,0,0)), f.x), mix(hash(i+vec3(0,1,0)), hash(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i+vec3(0,0,1)), hash(i+vec3(1,0,1)), f.x), mix(hash(i+vec3(0,1,1)), hash(i+vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float v = 0.0, a = 0.5; for(int i=0;i<5;i++){ v += a*noise(p); p *= 2.03; a *= 0.5; } return v; }
vec3 stars(vec3 d, float scale, float th){
  vec3 p = d*scale; vec3 c = floor(p); float h = hash(c);
  if(h < th) return vec3(0.0);
  vec3 o = vec3(hash(c+11.1), hash(c+23.7), hash(c+37.3))*0.6+0.2;
  float dist = length(fract(p) - o);
  float b = (h-th)/(1.0-th);
  float s = smoothstep(0.05 + 0.12*b, 0.0, dist);
  vec3 col = mix(vec3(1.0,0.78,0.6), vec3(0.65,0.82,1.0), hash(c+5.0));
  return col * s * (0.5 + 3.0*b*b);
}
void main(){
  vec3 d = normalize(vDir);
  float n = fbm(d*2.2 + vec3(3.1,1.7,0.0));
  float n2 = fbm(d*4.5 + vec3(n*1.8));
  float band = exp(-pow((d.y + 0.3*d.x + (n-0.5)*0.7)*2.4, 2.0));
  vec3 neb = mix(vec3(0.02,0.015,0.06), vec3(0.30,0.10,0.42), smoothstep(0.35,0.8,n2));
  neb = mix(neb, vec3(0.04,0.30,0.46), smoothstep(0.5,0.85,n)*0.85);
  neb += vec3(1.0,0.38,0.22) * pow(smoothstep(0.55,0.95,n2*n*1.7), 2.0) * 0.55;
  vec3 col = vec3(0.002,0.003,0.008) + neb*band*0.95 + neb*0.10;
  col *= mix(1.0, smoothstep(0.32,0.62,fbm(d*9.0)), band*0.75); // dust lanes
  col += stars(d, 180.0, 0.955);
  col += stars(d, 420.0, 0.97)*0.7;
  col += stars(d, 900.0, 0.9)*0.45*band;
  float sd = max(dot(d, sunDir), 0.0);
  col += vec3(1.0,0.9,0.75)*smoothstep(0.9993,0.9996,sd)*30.0;
  col += vec3(1.0,0.6,0.3)*pow(sd, 90.0)*1.2 + vec3(1.0,0.55,0.3)*pow(sd, 10.0)*0.10;
  gl_FragColor = vec4(col, 1.0);
}`;

export function createSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { sunDir: { value: SUN_DIR } },
    vertexShader: vert, fragmentShader: frag,
    side: THREE.BackSide, depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  return mesh;
}
