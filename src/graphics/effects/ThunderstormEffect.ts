import * as THREE from 'three';
import type { GestureType } from '../../config/constants';
import type { EffectContext, IEffect, PersonBounds } from './IEffect';

export interface ThunderstormHooks {
  onFlashChange?: (intensity: number) => void;
  onThunderStrike?: () => void;
}

interface RainLayerSpec {
  count: number;
  zMin: number;
  zMax: number;
  speedMin: number;
  speedMax: number;
  widthMin: number;
  widthMax: number;
  lengthMin: number;
  lengthMax: number;
  opacity: number;
}

const WIND_ANGLE_RAD = (2.0 * Math.PI) / 180;
const WIND_SLOPE = Math.tan(WIND_ANGLE_RAD);

const RAIN_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aOffset;
  attribute float aSpeed;
  attribute vec2 aSize;
  attribute float aPhase;

  uniform float uTime;
  uniform float uRainCenterX;
  uniform float uRainWidth;
  uniform float uRainTopY;
  uniform float uRainHeight;
  uniform float uWindSlope;

  varying vec2 vUv;
  varying float vPhase;
  varying float vWorldY;
  varying float vEdgeX;

  void main() {
    vUv = uv;
    vPhase = aPhase;

    float wrapSpan = uRainHeight + 8.0;
    float fallDist = uTime * aSpeed + aPhase * wrapSpan;
    float y = (uRainTopY + 4.0) - mod(fallDist, wrapSpan);

    float windDriftNorm = (fallDist * uWindSlope) / max(uRainWidth, 0.5);
    float normX = mod(aOffset.x + windDriftNorm + 0.5, 1.0) - 0.5;
    float x = uRainCenterX + normX * uRainWidth;

    vec2 dir = normalize(vec2(uWindSlope, -1.0));
    vec2 perp = vec2(-dir.y, dir.x);
    vec2 localPos = perp * (position.x * aSize.x) + dir * (position.y * aSize.y);

    vec3 worldPos = vec3(x + localPos.x, y + localPos.y, aOffset.z);
    vWorldY = worldPos.y;
    vEdgeX = abs(normX) * 2.0;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
  }
`;

const RAIN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uOpacity;
  uniform float uFade;
  uniform float uFlash;
  uniform float uRainTopY;

  varying vec2 vUv;
  varying float vPhase;
  varying float vWorldY;
  varying float vEdgeX;

  void main() {
    float xNorm = (vUv.x - 0.5) * 2.0;
    float horiz = exp(-xNorm * xNorm * 3.2);

    float vertMask = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
    float shimmer = 0.84 + 0.16 * sin(vUv.y * 5.0 + vPhase * 18.0);

    float cloudEmerge = smoothstep(uRainTopY + 0.18, uRainTopY - 0.55, vWorldY);
    float shoulderMask = smoothstep(1.02, 0.68, vEdgeX);

    float mask = horiz * vertMask * shimmer * cloudEmerge * shoulderMask;
    vec3 whiteWater = mix(vec3(0.96, 0.985, 1.0), vec3(1.0, 1.0, 1.0), clamp(uFlash * 2.0, 0.0, 1.0));
    float alpha = mask * uOpacity * (0.66 + 0.34 * vPhase) * uFade * (1.0 + uFlash * 1.15);

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(whiteWater, clamp(alpha, 0.0, 0.94));
  }
`;

const DROPLET_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aOffset;
  attribute float aSpeed;
  attribute float aRadius;
  attribute float aPhase;

  uniform float uTime;
  uniform float uRainCenterX;
  uniform float uRainWidth;
  uniform float uRainTopY;
  uniform float uRainHeight;

  varying vec2 vUv;
  varying float vPhase;
  varying float vWorldY;
  varying float vEdgeX;

  void main() {
    vUv = uv;
    vPhase = aPhase;

    float fallDist = uTime * aSpeed + aPhase * uRainHeight;
    float y = uRainTopY - mod(fallDist, uRainHeight);
    float swayNorm = (sin(uTime * 3.0 + aPhase * 28.0) * 0.07) / max(uRainWidth, 0.5);
    float normX = mod(aOffset.x + swayNorm + 0.5, 1.0) - 0.5;
    float x = uRainCenterX + normX * uRainWidth;

    vec3 worldPos = vec3(x + position.x * aRadius, y + position.y * aRadius * 1.4, aOffset.z);
    vWorldY = worldPos.y;
    vEdgeX = abs(normX) * 2.0;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
  }
`;

const DROPLET_FRAGMENT_SHADER = /* glsl */ `
  uniform float uFade;
  uniform float uFlash;
  uniform float uRainTopY;

  varying vec2 vUv;
  varying float vPhase;
  varying float vWorldY;
  varying float vEdgeX;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    float core = exp(-r * r * 4.2);
    float rim = smoothstep(0.5, 0.86, r) * (1.0 - smoothstep(0.86, 1.0, r));
    float cloudEmerge = smoothstep(uRainTopY + 0.1, uRainTopY - 0.45, vWorldY);
    float shoulderMask = smoothstep(1.0, 0.72, vEdgeX);

    float alpha = (core * 0.55 + rim * 0.45) * (0.45 + 0.45 * vPhase) * cloudEmerge * shoulderMask * uFade * (1.0 + uFlash * 1.4);
    vec3 color = vec3(0.96, 0.99, 1.0);
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.9));
  }
`;

const CLOUD_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform float uFlash;
  uniform float uBoltUvX;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 41.3);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float val = 0.0;
    float amp = 0.52;
    for (int i = 0; i < 5; i++) {
      val += amp * noise(p);
      p = p * 2.04 + vec2(13.7, 7.9);
      amp *= 0.5;
    }
    return val;
  }

  void main() {
    vec2 centered = (vUv - vec2(0.5, 0.48)) * vec2(2.0, 2.0);
    float radial = length(centered * vec2(0.92, 1.15));

    vec2 uv = vec2(vUv.x * 3.8 + uTime * 0.055, vUv.y * 2.6);
    float puffA = fbm(uv);
    float puffB = fbm(uv * 1.85 - vec2(uTime * 0.03, 0.15));
    float combined = puffA * 0.65 + puffB * 0.35;

    float puffEnvelope = 1.0 - smoothstep(0.32, 0.98, radial - combined * 0.34);
    float horizSoft = smoothstep(0.0, 0.24, vUv.x) * smoothstep(1.0, 0.76, vUv.x);
    float density = smoothstep(0.18, 0.7, puffEnvelope) * horizSoft;

    vec3 cloudHighlight = vec3(0.89, 0.91, 0.95);
    vec3 cloudShadow = vec3(0.30, 0.35, 0.44);
    float shading = clamp(vUv.y * 0.52 + puffA * 0.55, 0.0, 1.0);
    vec3 baseColor = mix(cloudShadow, cloudHighlight, shading);

    // Localized dynamic intra-cloud sheet flash centered around the active lightning strike origin
    float strikeDist = length((vUv - vec2(uBoltUvX, 0.42)) * vec2(1.4, 1.8));
    float sheetHotspot = exp(-strikeDist * strikeDist * 4.5);
    float lightningGlow = ((1.0 - vUv.y * 0.4) * puffB * 0.65 + sheetHotspot * 1.35) * uFlash * 3.6;
    vec3 color = mix(baseColor, vec3(0.82, 0.93, 1.0), clamp(lightningGlow, 0.0, 0.95));

    float alpha = clamp(density * 0.96, 0.0, 0.95) * uFade;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

const BOLT_VERTEX_SHADER = /* glsl */ `
  attribute float aEdge;
  attribute float aProgress;

  varying float vEdge;
  varying float vProgress;

  void main() {
    vEdge = aEdge;
    vProgress = aProgress;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BOLT_FRAGMENT_SHADER = /* glsl */ `
  uniform float uIntensity;
  uniform float uFade;

  varying float vEdge;
  varying float vProgress;

  void main() {
    float dist = abs(vEdge);
    // Razor-bright electric white core surrounded by glowing icy-cyan halo
    float core = exp(-pow(dist / 0.22, 2.0));
    float aura = exp(-pow(dist / 0.68, 2.0));

    float tipFade = smoothstep(0.0, 0.06, vProgress) * smoothstep(1.0, 0.85, vProgress);
    vec3 color = mix(vec3(0.52, 0.80, 1.0), vec3(0.98, 0.99, 1.0), core);
    float alpha = clamp((core * 1.0 + aura * 0.65) * tipFade * uIntensity * uFade, 0.0, 1.0);

    if (alpha < 0.005) discard;
    gl_FragColor = vec4(color * (1.2 + uIntensity * 0.8), alpha);
  }
`;

export class ThunderstormEffect implements IEffect {
  readonly type: GestureType = 'THUNDERSTORM';

  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private readonly group = new THREE.Group();
  private readonly rainMaterials: THREE.ShaderMaterial[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private cloudMesh!: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private dropletMat!: THREE.ShaderMaterial;
  private lightningGroup = new THREE.Group();
  private boltMaterial!: THREE.ShaderMaterial;
  private boltMeshes: THREE.Mesh[] = [];
  private lightningLight!: THREE.PointLight;

  private active = false;
  private fade = 0;
  private simTime = 0;
  private lightningTimer = 0;
  private nextStrikeDelay = 0.55;
  private strikeClock = -1;
  private strikeDurationMs = 430;
  private isTripleStrike = false;
  private flashIntensity = 0;
  private boltUvX = 0.5;

  private rainCenterX = 0;
  private rainWidth = 2.6;
  private rainTopY = 1.9;
  private rainHeight = 6.5;

  constructor(private readonly hooks: ThunderstormHooks = {}) {
    this.group.visible = false;
    this.group.name = 'ThunderstormEffectGroup';
  }

  init(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.scene = scene;
    this.camera = camera;

    const layers: RainLayerSpec[] = [
      {
        count: 1100,
        zMin: 0.6,
        zMax: 1.8,
        speedMin: 13.5,
        speedMax: 18.0,
        widthMin: 0.011,
        widthMax: 0.024,
        lengthMin: 4.5,
        lengthMax: 7.8,
        opacity: 0.64,
      },
      {
        count: 1900,
        zMin: -0.4,
        zMax: 0.55,
        speedMin: 10.5,
        speedMax: 14.5,
        widthMin: 0.007,
        widthMax: 0.015,
        lengthMin: 3.6,
        lengthMax: 6.2,
        opacity: 0.52,
      },
      {
        count: 1700,
        zMin: -1.8,
        zMax: -0.45,
        speedMin: 8.0,
        speedMax: 11.2,
        widthMin: 0.0045,
        widthMax: 0.0095,
        lengthMin: 2.6,
        lengthMax: 4.8,
        opacity: 0.38,
      },
    ];

    for (const spec of layers) {
      this.group.add(this.createRainLayerMesh(spec));
    }

    this.group.add(this.createDropletLayerMesh(850));

    const cloudGeo = new THREE.PlaneGeometry(1, 1);
    const cloudMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFade: { value: 0 },
        uFlash: { value: 0 },
        uBoltUvX: { value: 0.5 },
      },
      vertexShader: CLOUD_VERTEX_SHADER,
      fragmentShader: CLOUD_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
    });
    this.cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    this.cloudMesh.position.set(0, 1.8, -0.35);
    this.cloudMesh.renderOrder = 6;
    this.group.add(this.cloudMesh);
    this.disposables.push(cloudGeo, cloudMat);

    // Volumetric glowing electric ribbon shader for branching lightning bolts
    this.boltMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uIntensity: { value: 0 },
        uFade: { value: 0 },
      },
      vertexShader: BOLT_VERTEX_SHADER,
      fragmentShader: BOLT_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposables.push(this.boltMaterial);
    this.lightningGroup.position.set(0, 0, -0.55);
    this.lightningGroup.renderOrder = 5;
    this.group.add(this.lightningGroup);

    // Dynamic localized PointLight illuminating the rain & clouds on lightning strike
    this.lightningLight = new THREE.PointLight(0xcce4ff, 0, 14, 1.5);
    this.lightningLight.position.set(0, 1.8, 0.5);
    this.group.add(this.lightningLight);

    this.scene.add(this.group);
    this.syncLayoutFromPerson();
  }

  start(context: EffectContext): void {
    this.active = true;
    this.group.visible = true;
    this.lightningTimer = 0;
    this.nextStrikeDelay = 0.35 + Math.random() * 0.45;
    this.strikeClock = -1;
    this.flashIntensity = 0;
    this.syncLayoutFromPerson(context.personBounds);
  }

  update(dtSeconds: number, _elapsedSeconds: number, context: EffectContext): void {
    this.simTime += dtSeconds;

    if (this.active) {
      this.fade = Math.min(1, this.fade + dtSeconds / 0.32);
    } else {
      this.fade = Math.max(0, this.fade - dtSeconds / 0.35);
      if (this.fade <= 0.001) {
        this.group.visible = false;
        this.lightningLight.intensity = 0;
        this.hooks.onFlashChange?.(0);
        return;
      }
    }

    this.syncLayoutFromPerson(context.personBounds);
    this.updateLightning(dtSeconds);

    for (const mat of this.rainMaterials) {
      mat.uniforms['uTime']!.value = this.simTime;
      mat.uniforms['uFade']!.value = this.fade;
      mat.uniforms['uFlash']!.value = this.flashIntensity;
      mat.uniforms['uRainCenterX']!.value = this.rainCenterX;
      mat.uniforms['uRainWidth']!.value = this.rainWidth;
      mat.uniforms['uRainTopY']!.value = this.rainTopY;
      mat.uniforms['uRainHeight']!.value = this.rainHeight;
    }

    this.dropletMat.uniforms['uTime']!.value = this.simTime;
    this.dropletMat.uniforms['uFade']!.value = this.fade;
    this.dropletMat.uniforms['uFlash']!.value = this.flashIntensity;
    this.dropletMat.uniforms['uRainCenterX']!.value = this.rainCenterX;
    this.dropletMat.uniforms['uRainWidth']!.value = this.rainWidth;
    this.dropletMat.uniforms['uRainTopY']!.value = this.rainTopY;
    this.dropletMat.uniforms['uRainHeight']!.value = this.rainHeight;

    this.cloudMesh.material.uniforms['uTime']!.value = this.simTime;
    this.cloudMesh.material.uniforms['uFade']!.value = this.fade;
    this.cloudMesh.material.uniforms['uFlash']!.value = this.flashIntensity;
    this.cloudMesh.material.uniforms['uBoltUvX']!.value = this.boltUvX;
  }

  stop(): void {
    this.active = false;
    this.strikeClock = -1;
    this.flashIntensity = 0;
    this.lightningLight.intensity = 0;
    this.boltMaterial.uniforms['uIntensity']!.value = 0;
    this.hooks.onFlashChange?.(0);
  }

  isActive(): boolean {
    return this.active || this.fade > 0.001;
  }

  dispose(): void {
    this.clearLightningMeshes();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.rainMaterials.length = 0;
    this.scene?.remove(this.group);
  }

  private createRainLayerMesh(spec: RainLayerSpec): THREE.Mesh {
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const instancedGeo = new THREE.InstancedBufferGeometry();
    instancedGeo.index = baseGeo.index;
    instancedGeo.attributes['position'] = baseGeo.attributes['position']!;
    instancedGeo.attributes['uv'] = baseGeo.attributes['uv']!;
    instancedGeo.instanceCount = spec.count;

    const offsets = new Float32Array(spec.count * 3);
    const speeds = new Float32Array(spec.count);
    const sizes = new Float32Array(spec.count * 2);
    const phases = new Float32Array(spec.count);

    for (let i = 0; i < spec.count; i++) {
      offsets[i * 3 + 0] = Math.random() - 0.5;
      offsets[i * 3 + 1] = 0;
      offsets[i * 3 + 2] = spec.zMin + Math.random() * (spec.zMax - spec.zMin);

      speeds[i] = spec.speedMin + Math.random() * (spec.speedMax - spec.speedMin);
      sizes[i * 2 + 0] = spec.widthMin + Math.random() * (spec.widthMax - spec.widthMin);
      sizes[i * 2 + 1] = spec.lengthMin + Math.random() * (spec.lengthMax - spec.lengthMin);
      phases[i] = Math.random();
    }

    instancedGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    instancedGeo.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(speeds, 1));
    instancedGeo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 2));
    instancedGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    instancedGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 30);

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uRainCenterX: { value: 0 },
        uRainWidth: { value: 2.6 },
        uRainTopY: { value: 1.9 },
        uRainHeight: { value: 6.5 },
        uWindSlope: { value: WIND_SLOPE },
        uOpacity: { value: spec.opacity },
        uFade: { value: 0 },
        uFlash: { value: 0 },
      },
      vertexShader: RAIN_VERTEX_SHADER,
      fragmentShader: RAIN_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.NormalBlending,
      depthWrite: false,
    });

    this.rainMaterials.push(material);
    this.disposables.push(baseGeo, instancedGeo, material);

    const mesh = new THREE.Mesh(instancedGeo, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    return mesh;
  }

  private createDropletLayerMesh(count: number): THREE.Mesh {
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const instancedGeo = new THREE.InstancedBufferGeometry();
    instancedGeo.index = baseGeo.index;
    instancedGeo.attributes['position'] = baseGeo.attributes['position']!;
    instancedGeo.attributes['uv'] = baseGeo.attributes['uv']!;
    instancedGeo.instanceCount = count;

    const offsets = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const radii = new Float32Array(count);
    const phases = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      offsets[i * 3 + 0] = Math.random() - 0.5;
      offsets[i * 3 + 1] = 0;
      offsets[i * 3 + 2] = -1.2 + Math.random() * 2.8;

      speeds[i] = 5.5 + Math.random() * 6.5;
      radii[i] = 0.016 + Math.random() * 0.028;
      phases[i] = Math.random();
    }

    instancedGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    instancedGeo.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(speeds, 1));
    instancedGeo.setAttribute('aRadius', new THREE.InstancedBufferAttribute(radii, 1));
    instancedGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    instancedGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 30);

    this.dropletMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uRainCenterX: { value: 0 },
        uRainWidth: { value: 2.6 },
        uRainTopY: { value: 1.9 },
        uRainHeight: { value: 6.5 },
        uFade: { value: 0 },
        uFlash: { value: 0 },
      },
      vertexShader: DROPLET_VERTEX_SHADER,
      fragmentShader: DROPLET_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.disposables.push(baseGeo, instancedGeo, this.dropletMat);

    const mesh = new THREE.Mesh(instancedGeo, this.dropletMat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    return mesh;
  }

  private updateLightning(dtSeconds: number): void {
    if (this.active && this.strikeClock < 0) {
      this.lightningTimer += dtSeconds;
      if (this.lightningTimer >= this.nextStrikeDelay) {
        this.triggerStrike();
      }
    }

    if (this.strikeClock >= 0) {
      this.strikeClock += dtSeconds;
      const ms = this.strikeClock * 1000;

      // Dynamic double/triple-pulse atmospheric lightning envelope
      let intensity = 0;
      if (ms < 45) {
        intensity = 0.28 * Math.min(1, ms / 16);
      } else if (ms < 105) {
        const t = (ms - 45) / 60;
        intensity = 0.28 * (1 - t) + 0.05 * t;
      } else if (ms < 145) {
        const t = (ms - 105) / 40;
        intensity = 0.05 + (0.21 - 0.05) * t;
      } else if (this.isTripleStrike && ms < 205) {
        const t = (ms - 145) / 60;
        intensity = t < 0.45 ? 0.08 : 0.24;
      } else if (ms < this.strikeDurationMs) {
        const decayStart = this.isTripleStrike ? 205 : 145;
        const t = (ms - decayStart) / Math.max(1, this.strikeDurationMs - decayStart);
        intensity = (this.isTripleStrike ? 0.24 : 0.21) * Math.exp(-3.4 * t);
      } else {
        this.strikeClock = -1;
        intensity = 0;
      }

      this.flashIntensity = intensity * this.fade;
      const boltNorm = Math.min(1.25, (this.flashIntensity / 0.25) * 1.15);
      this.boltMaterial.uniforms['uIntensity']!.value = boltNorm;
      this.boltMaterial.uniforms['uFade']!.value = this.fade;
      this.lightningLight.intensity = boltNorm * 5.2;
      this.hooks.onFlashChange?.(this.flashIntensity);
    } else if (this.flashIntensity > 0) {
      this.flashIntensity = 0;
      this.boltMaterial.uniforms['uIntensity']!.value = 0;
      this.lightningLight.intensity = 0;
      this.hooks.onFlashChange?.(0);
    }
  }

  private triggerStrike(): void {
    this.lightningTimer = 0;
    this.nextStrikeDelay = 1.45 + Math.random() * 1.65;
    this.strikeClock = 0;
    this.isTripleStrike = Math.random() > 0.55;
    this.strikeDurationMs = this.isTripleStrike ? 475 : 395;
    this.rebuildLightningBolt();
    this.hooks.onThunderStrike?.();
  }

  private rebuildLightningBolt(): void {
    this.clearLightningMeshes();
    if (!this.camera) return;

    const normOffset = (Math.random() - 0.5) * 0.62;
    this.boltUvX = 0.5 + normOffset * 0.65;

    const startX = this.rainCenterX + normOffset * this.rainWidth;
    const startY = this.rainTopY + 0.12;
    const endX = startX + (Math.random() - 0.5) * this.rainWidth * 0.38;
    const endY = this.rainTopY - this.rainHeight * (0.42 + Math.random() * 0.24);

    this.lightningLight.position.set(startX, startY - 0.1, 0.5);

    const mainPoints = this.subdivideJagged(
      new THREE.Vector3(startX, startY, 0),
      new THREE.Vector3(endX, endY, 0),
      0.38,
      5
    );
    this.addBoltRibbon(mainPoints, 0.085);

    // Add 2-3 branching jagged secondary arcs for realistic electric structure
    const branchFractions = [0.22, 0.45, 0.68];
    for (let i = 0; i < branchFractions.length; i++) {
      if (i === 2 && Math.random() < 0.35) continue;
      const frac = branchFractions[i]!;
      const branchStart = mainPoints[Math.floor(mainPoints.length * frac)];
      if (!branchStart) continue;

      const dirSign = i % 2 === 0 ? 1 : -1;
      const branchEnd = new THREE.Vector3(
        branchStart.x + dirSign * (0.35 + Math.random() * 0.55),
        branchStart.y - (0.45 + Math.random() * 0.65),
        0
      );
      const branchPoints = this.subdivideJagged(branchStart, branchEnd, 0.22, 3);
      this.addBoltRibbon(branchPoints, 0.042);

      // Tiny sub-fork off first main branch
      if (i === 0 && branchPoints.length > 4) {
        const subStart = branchPoints[Math.floor(branchPoints.length * 0.5)]!;
        const subEnd = new THREE.Vector3(
          subStart.x + dirSign * (0.18 + Math.random() * 0.25),
          subStart.y - (0.22 + Math.random() * 0.28),
          0
        );
        this.addBoltRibbon(this.subdivideJagged(subStart, subEnd, 0.12, 2), 0.025);
      }
    }
  }

  private addBoltRibbon(points: THREE.Vector3[], halfWidth: number): void {
    if (points.length < 2) return;
    const n = points.length;
    const positions = new Float32Array(n * 2 * 3);
    const edges = new Float32Array(n * 2);
    const progresses = new Float32Array(n * 2);
    const indices: number[] = [];

    for (let i = 0; i < n; i++) {
      const p = points[i]!;
      const prev = points[Math.max(0, i - 1)]!;
      const next = points[Math.min(n - 1, i + 1)]!;

      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const len = Math.hypot(tx, ty) || 1;
      const nx = -ty / len;
      const ny = tx / len;

      const progress = i / (n - 1);
      const w = halfWidth * (1.0 - progress * 0.45);

      const vLeft = i * 2;
      const vRight = i * 2 + 1;

      positions[vLeft * 3 + 0] = p.x - nx * w;
      positions[vLeft * 3 + 1] = p.y - ny * w;
      positions[vLeft * 3 + 2] = p.z;
      edges[vLeft] = -1;
      progresses[vLeft] = progress;

      positions[vRight * 3 + 0] = p.x + nx * w;
      positions[vRight * 3 + 1] = p.y + ny * w;
      positions[vRight * 3 + 2] = p.z;
      edges[vRight] = 1;
      progresses[vRight] = progress;

      if (i < n - 1) {
        const a = i * 2;
        const b = i * 2 + 1;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aEdge', new THREE.BufferAttribute(edges, 1));
    geo.setAttribute('aProgress', new THREE.BufferAttribute(progresses, 1));
    geo.setIndex(indices);

    const mesh = new THREE.Mesh(geo, this.boltMaterial);
    mesh.frustumCulled = false;
    this.lightningGroup.add(mesh);
    this.boltMeshes.push(mesh);
  }

  private subdivideJagged(
    start: THREE.Vector3,
    end: THREE.Vector3,
    displacement: number,
    depth: number
  ): THREE.Vector3[] {
    let points = [start.clone(), end.clone()];
    let disp = displacement;

    for (let iter = 0; iter < depth; iter++) {
      const next: THREE.Vector3[] = [];
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i]!;
        const b = points[i + 1]!;
        const mid = a.clone().lerp(b, 0.5);
        mid.x += (Math.random() - 0.5) * disp;
        mid.y += (Math.random() - 0.5) * disp * 0.25;
        next.push(a, mid);
      }
      next.push(points[points.length - 1]!);
      points = next;
      disp *= 0.55;
    }

    return points;
  }

  private clearLightningMeshes(): void {
    for (const mesh of this.boltMeshes) {
      mesh.geometry.dispose();
      this.lightningGroup.remove(mesh);
    }
    this.boltMeshes = [];
  }

  private syncLayoutFromPerson(personBounds?: PersonBounds): void {
    if (!this.camera) return;

    const bounds = this.getFrustumBoundsAtZ(0);
    const cloudBounds = this.getFrustumBoundsAtZ(this.cloudMesh.position.z);

    const centerNormX = personBounds?.centerX ?? 0.5;
    const headTopNormY = personBounds?.headTopY ?? 0.22;
    const shoulderNormW = personBounds?.shoulderWidth ?? 0.42;

    const worldCenterX = (centerNormX - 0.5) * bounds.width;
    const headTopWorldY = (0.5 - headTopNormY) * bounds.height;
    const shoulderWorldW = Math.max(1.8, Math.min(bounds.width * 0.72, shoulderNormW * bounds.width));

    const cloudWidth = shoulderWorldW * 1.24;
    const cloudHeight = cloudBounds.height * 0.28;
    const targetCloudY = Math.min(
      cloudBounds.height * 0.44,
      Math.max(0.45, headTopWorldY + cloudHeight * 0.36)
    );

    this.cloudMesh.scale.set(cloudWidth, cloudHeight, 1);
    this.cloudMesh.position.x = worldCenterX;
    this.cloudMesh.position.y = targetCloudY;

    this.rainCenterX = worldCenterX;
    this.rainWidth = shoulderWorldW * 1.04;
    this.rainTopY = targetCloudY - cloudHeight * 0.05;
    this.rainHeight = Math.max(4.8, this.rainTopY - (-bounds.height * 0.55) + 1.2);
  }

  private getFrustumBoundsAtZ(worldZ: number): { width: number; height: number } {
    if (!this.camera) return { width: 10, height: 6 };
    const distance = Math.max(0.5, this.camera.position.z - worldZ);
    const vFov = (this.camera.fov * Math.PI) / 180;
    const height = 2 * Math.tan(vFov / 2) * distance;
    const width = height * this.camera.aspect;
    return { width, height };
  }
}
