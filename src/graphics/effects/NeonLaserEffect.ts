import * as THREE from 'three';
import type { GestureType } from '../../config/constants';
import type { EffectContext, IEffect, PersonBounds } from './IEffect';

export interface NeonLaserHooks {
  onDiscoPulse?: (intensity: number, rgb: string) => void;
}

interface PairedLaserSpec {
  z: number;
  baseAngle: number;
  sweepAmp: number;
  sweepFreq: number;
  phase: number;
  length: number;
  widthBottom: number;
  widthTop: number;
  tintMix: number;
  intensity: number;
  beatPhase: number;
}

interface PairedLaserHandle {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  spec: PairedLaserSpec;
}

const DISCO_PULSE_PALETTE = [
  '184, 41, 255',  // Neon Purple
  '232, 56, 255',  // Electric Magenta
  '56, 232, 255',  // Cyber Cyan
  '168, 85, 247',  // Royal Violet
] as const;

const PAIRED_LASER_VERTEX_SHADER = /* glsl */ `
  uniform float uWidthBottom;
  uniform float uWidthTop;

  varying vec2 vUv;

  void main() {
    vUv = uv;
    float w = mix(uWidthBottom, uWidthTop, uv.y);
    vec3 displaced = vec3(position.x * w, uv.y, position.z);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const PAIRED_LASER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform float uTintMix;
  uniform float uIntensity;
  uniform float uBeatBoost;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 37.2);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.04 + vec2(11.3, 6.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float dA = abs(vUv.x - 0.14);
    float dB = abs(vUv.x - 0.86);

    float thickCoreA = exp(-pow(dA / 0.044, 2.0));
    float thickCoreB = exp(-pow(dB / 0.044, 2.0));
    float beamHaloA = exp(-pow(dA / 0.135, 2.0));
    float beamHaloB = exp(-pow(dB / 0.135, 2.0));

    float thickBeams = clamp(thickCoreA + thickCoreB, 0.0, 1.25);
    float beamHalos = clamp(beamHaloA + beamHaloB, 0.0, 1.0);

    float bridgeMask = smoothstep(0.07, 0.25, vUv.x) * smoothstep(0.93, 0.75, vUv.x);
    float smokeWave = 0.64 + 0.36 * fbm(vec2(vUv.x * 3.4 + uTime * 0.26, vUv.y * 3.0 - uTime * 0.78));
    float centerBridge = bridgeMask * smokeWave * 0.36;

    float outerFeather = smoothstep(0.0, 0.11, vUv.x) * smoothstep(1.0, 0.89, vUv.x);
    float longMask = smoothstep(0.02, 0.11, vUv.y) * smoothstep(1.0, 0.74, vUv.y);

    vec3 purpleDeep = vec3(0.58, 0.12, 0.98);
    vec3 purpleNeon = vec3(0.78, 0.24, 1.00);
    vec3 magentaViolet = vec3(0.94, 0.34, 0.98);
    vec3 lavenderSpine = vec3(0.98, 0.82, 1.00);

    vec3 beamColor = mix(purpleNeon, magentaViolet, uTintMix + 0.18 * sin(uTime * 2.1 + vUv.y * 3.0));
    vec3 bridgeColor = mix(purpleDeep, purpleNeon, smokeWave);

    float pulseGain = 1.0 + uBeatBoost * 0.45;
    vec3 finalRgb =
      (beamColor * (thickBeams * 1.05 + beamHalos * 0.54) +
      lavenderSpine * (thickBeams * (0.42 + uBeatBoost * 0.22)) +
      bridgeColor * (centerBridge * 0.95)) * pulseGain;

    float alpha = (thickBeams * 0.92 + beamHalos * 0.40 + centerBridge * 0.68) * outerFeather * longMask;
    alpha = clamp(alpha, 0.0, 1.0) * uFade * uIntensity * (0.9 + uBeatBoost * 0.25);

    if (alpha < 0.004) discard;
    gl_FragColor = vec4(finalRgb * uFade * uIntensity, alpha);
  }
`;

const SMOKE_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SMOKE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform float uDiscoPulse;
  uniform vec2 uCenterUv;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(197.3, 419.1));
    p += dot(p, p + 53.7);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec2(7.4, 13.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    // Dynamic swirling neon-purple stage smoke + disco spotlight aura behind torso
    vec2 p1 = vec2(vUv.x * 2.6 + uTime * 0.16, vUv.y * 2.0 - uTime * 0.25);
    float warp = fbm(p1);
    float smoke = fbm(p1 * 1.45 + vec2(warp * 0.85, -uTime * 0.18));

    float softEdge = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x) *
                     smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.82, vUv.y);
    float density = smoothstep(0.3, 0.78, smoke) * softEdge;

    // Rotating radial disco club prism rays behind the user pulsing with the beat
    vec2 delta = (vUv - uCenterUv) * vec2(1.65, 1.0);
    float dist = length(delta);
    float angle = atan(delta.y, delta.x);
    float raySweep = 0.5 + 0.5 * cos(angle * 6.0 + uTime * 2.2);
    float discoRays = pow(raySweep, 4.0) * exp(-dist * 1.35) * (0.28 + uDiscoPulse * 0.85);

    vec3 smokeCol = mix(vec3(0.38, 0.09, 0.70), vec3(0.75, 0.25, 0.98), warp);
    vec3 discoRayCol = mix(vec3(0.76, 0.22, 1.0), vec3(0.32, 0.88, 1.0), 0.5 + 0.5 * sin(uTime * 1.7 + angle));

    vec3 color = smokeCol * density * 0.34 + discoRayCol * discoRays;
    float alpha = clamp(density * 0.28 + discoRays * 0.42, 0.0, 0.75) * uFade;

    if (alpha < 0.003) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

const WHITE_BLINK_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aOffset;
  attribute float aPhase;
  attribute float aSize;
  attribute float aBlinkRate;
  attribute vec3 aColor;

  uniform float uTime;

  varying vec2 vUv;
  varying float vPhase;
  varying float vBlinkRate;
  varying vec3 vColor;

  void main() {
    vUv = uv;
    vPhase = aPhase;
    vBlinkRate = aBlinkRate;
    vColor = aColor;

    vec3 pos = aOffset;
    pos.x += sin(uTime * 1.25 + aPhase * 21.0) * 0.32;
    pos.y += cos(uTime * 1.05 + aPhase * 27.0) * 0.24;

    vec3 worldPos = vec3(pos.x + position.x * aSize, pos.y + position.y * aSize, pos.z);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
  }
`;

const WHITE_BLINK_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform float uDiscoPulse;

  varying vec2 vUv;
  varying float vPhase;
  varying float vBlinkRate;
  varying vec3 vColor;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Crisp visible micro pinpoint + delicate 4-point star glint so micro white particles read clearly
    float dotCore = exp(-r * r * 5.2);
    float crossGlint =
      exp(-abs(p.x) * 10.5) * exp(-abs(p.y) * 2.8) +
      exp(-abs(p.y) * 10.5) * exp(-abs(p.x) * 2.8);
    float shape = clamp(dotCore + crossGlint * 0.42, 0.0, 1.0);

    // Rapid twinkling micro blink-blink synchronized gently with disco beat surges
    float wave = 0.5 + 0.5 * sin(uTime * vBlinkRate + vPhase * 62.83);
    float blink = 0.12 + 0.88 * pow(wave, 4.0);
    float partyBoost = 1.0 + uDiscoPulse * 0.55;

    float alpha = shape * blink * 0.96 * uFade;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(vColor * (1.28 + blink * 0.6) * partyBoost, alpha);
  }
`;

export class NeonLaserEffect implements IEffect {
  readonly type: GestureType = 'NEON_LASER';

  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private readonly group = new THREE.Group();
  private readonly pairs: PairedLaserHandle[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private smokeMesh!: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private dustMat!: THREE.ShaderMaterial;
  private ambientLaserLight!: THREE.PointLight;

  private active = false;
  private fade = 0;
  private simTime = 0;
  private lastBeatIndex = -1;

  constructor(private readonly hooks: NeonLaserHooks = {}) {
    this.group.visible = false;
    this.group.name = 'NeonLaserEffectGroup';
  }

  init(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.scene = scene;
    this.camera = camera;

    // 1. Dynamic neon-purple stage smoke + rotating disco prism rays behind user
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    const smokeMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFade: { value: 0 },
        uDiscoPulse: { value: 0 },
        uCenterUv: { value: new THREE.Vector2(0.5, 0.48) },
      },
      vertexShader: SMOKE_VERTEX_SHADER,
      fragmentShader: SMOKE_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.smokeMesh = new THREE.Mesh(smokeGeo, smokeMat);
    this.smokeMesh.position.set(0, 0, -2.7);
    this.smokeMesh.renderOrder = 1;
    this.group.add(this.smokeMesh);
    this.disposables.push(smokeGeo, smokeMat);

    // 2. Two paired neon-purple laser fans originating behind torso & sweeping briskly with disco pulse
    const specs: PairedLaserSpec[] = [
      {
        z: -2.0,
        baseAngle: Math.PI * 0.5,
        sweepAmp: 0.74,
        sweepFreq: 1.56,
        phase: 0.0,
        length: 9.2,
        widthBottom: 0.24,
        widthTop: 10.6,
        tintMix: 0.2,
        intensity: 0.96,
        beatPhase: 0.0,
      },
      {
        z: -2.15,
        baseAngle: -Math.PI * 0.5,
        sweepAmp: 0.74,
        sweepFreq: 1.46,
        phase: 1.15,
        length: 9.2,
        widthBottom: 0.24,
        widthTop: 10.6,
        tintMix: 0.65,
        intensity: 0.96,
        beatPhase: Math.PI,
      },
    ];

    for (const spec of specs) {
      const geo = new THREE.PlaneGeometry(1, 1);
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uFade: { value: 0 },
          uTintMix: { value: spec.tintMix },
          uIntensity: { value: spec.intensity },
          uBeatBoost: { value: 0 },
          uWidthBottom: { value: spec.widthBottom },
          uWidthTop: { value: spec.widthTop },
        },
        vertexShader: PAIRED_LASER_VERTEX_SHADER,
        fragmentShader: PAIRED_LASER_FRAGMENT_SHADER,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, -0.1, spec.z);
      mesh.scale.set(1, spec.length, 1);
      mesh.rotation.z = spec.baseAngle;
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;

      this.group.add(mesh);
      this.pairs.push({ mesh, spec });
      this.disposables.push(geo, mat);
    }

    // 3. 960 crisp micro white blink-blink party sparkles (micro sized yet clearly visible)
    this.group.add(this.createMicroWhiteSparkles(960));

    this.ambientLaserLight = new THREE.PointLight(0xb829ff, 0, 16, 1.5);
    this.ambientLaserLight.position.set(0, 1.2, 2.0);
    this.group.add(this.ambientLaserLight);

    this.scene.add(this.group);
    this.syncLayout(undefined);
  }

  start(context: EffectContext): void {
    this.active = true;
    this.group.visible = true;
    this.lastBeatIndex = -1;
    this.syncLayout(context.personBounds);
  }

  update(dtSeconds: number, _elapsedSeconds: number, context: EffectContext): void {
    this.simTime += dtSeconds;

    if (this.active) {
      this.fade = Math.min(1, this.fade + dtSeconds / 0.3);
    } else {
      this.fade = Math.max(0, this.fade - dtSeconds / 0.35);
      if (this.fade <= 0.001) {
        this.group.visible = false;
        this.ambientLaserLight.intensity = 0;
        this.hooks.onDiscoPulse?.(0, DISCO_PULSE_PALETTE[0]);
        return;
      }
    }

    this.syncLayout(context.personBounds);

    // ~128 BPM disco club beat envelope (every ~0.468s sharp attack + smooth decay)
    const beatPeriod = 0.468;
    const beatPhase = (this.simTime % beatPeriod) / beatPeriod;
    const beatIndex = Math.floor(this.simTime / beatPeriod);
    if (beatIndex !== this.lastBeatIndex) {
      this.lastBeatIndex = beatIndex;
    }
    const discoBeat = Math.exp(-beatPhase * 5.2);
    const pulseRgb = DISCO_PULSE_PALETTE[beatIndex % DISCO_PULSE_PALETTE.length]!;

    this.hooks.onDiscoPulse?.(discoBeat * 0.11 * this.fade, pulseRgb);

    for (const { mesh, spec } of this.pairs) {
      const angle = spec.baseAngle + Math.sin(this.simTime * spec.sweepFreq + spec.phase) * spec.sweepAmp;
      mesh.rotation.z = angle;

      // Alternating stereo disco blink accent between Left & Right laser pairs
      const altWave = 0.5 + 0.5 * Math.sin(this.simTime * (Math.PI / beatPeriod) + spec.beatPhase);
      const u = mesh.material.uniforms;
      u['uTime']!.value = this.simTime;
      u['uFade']!.value = this.fade;
      u['uBeatBoost']!.value = discoBeat * 0.55 + altWave * 0.35;
    }

    this.smokeMesh.material.uniforms['uTime']!.value = this.simTime;
    this.smokeMesh.material.uniforms['uFade']!.value = this.fade;
    this.smokeMesh.material.uniforms['uDiscoPulse']!.value = discoBeat;

    this.dustMat.uniforms['uTime']!.value = this.simTime;
    this.dustMat.uniforms['uFade']!.value = this.fade;
    this.dustMat.uniforms['uDiscoPulse']!.value = discoBeat;

    this.ambientLaserLight.intensity = (2.0 + discoBeat * 2.6) * this.fade;
  }

  stop(): void {
    this.active = false;
    this.hooks.onDiscoPulse?.(0, DISCO_PULSE_PALETTE[0]);
  }

  isActive(): boolean {
    return this.active || this.fade > 0.001;
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.pairs.length = 0;
    this.scene?.remove(this.group);
  }

  private syncLayout(personBounds?: PersonBounds): void {
    if (!this.camera) return;

    const smokeBounds = this.getFrustumBoundsAtZ(this.smokeMesh.position.z);
    this.smokeMesh.scale.set(smokeBounds.width * 1.15, smokeBounds.height * 1.15, 1);

    const centerNormX = personBounds?.centerX ?? 0.5;
    const headTopNormY = personBounds?.headTopY ?? 0.24;
    const torsoNormY = Math.min(0.76, headTopNormY + 0.28);

    const centerUv = this.smokeMesh.material.uniforms['uCenterUv']!.value as THREE.Vector2;
    centerUv.set(centerNormX, 1.0 - torsoNormY);

    for (const { mesh, spec } of this.pairs) {
      const b = this.getFrustumBoundsAtZ(spec.z);
      const originX = (centerNormX - 0.5) * b.width;
      const originY = (0.5 - torsoNormY) * b.height;
      mesh.position.set(originX, originY, spec.z);
    }
  }

  private getFrustumBoundsAtZ(worldZ: number): { width: number; height: number } {
    if (!this.camera) return { width: 10, height: 6 };
    const distance = Math.max(0.5, this.camera.position.z - worldZ);
    const vFov = (this.camera.fov * Math.PI) / 180;
    const height = 2 * Math.tan(vFov / 2) * distance;
    const width = height * this.camera.aspect;
    return { width, height };
  }

  private createMicroWhiteSparkles(count: number): THREE.Mesh {
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const instancedGeo = new THREE.InstancedBufferGeometry();
    instancedGeo.index = baseGeo.index;
    instancedGeo.attributes['position'] = baseGeo.attributes['position']!;
    instancedGeo.attributes['uv'] = baseGeo.attributes['uv']!;
    instancedGeo.instanceCount = count;

    const offsets = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);
    const blinkRates = new Float32Array(count);
    const colors = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      offsets[i * 3 + 0] = (Math.random() - 0.5) * 12.2;
      offsets[i * 3 + 1] = (Math.random() - 0.5) * 7.2;
      offsets[i * 3 + 2] = -3.1 + Math.random() * 2.8;
      phases[i] = Math.random();
      // Micro pinpoint scale calibrated to remain crisply visible (0.018 - 0.040 world units)
      sizes[i] = 0.018 + Math.random() * 0.022;
      blinkRates[i] = 4.2 + Math.random() * 7.8;

      // Predominantly pure crisp white (~75%) with subtle ice-lavender & ice-cyan micro accents
      if (i % 5 === 0) {
        colors[i * 3 + 0] = 0.92;
        colors[i * 3 + 1] = 0.80;
        colors[i * 3 + 2] = 1.0;
      } else if (i % 9 === 0) {
        colors[i * 3 + 0] = 0.82;
        colors[i * 3 + 1] = 0.96;
        colors[i * 3 + 2] = 1.0;
      } else {
        colors[i * 3 + 0] = 1.0;
        colors[i * 3 + 1] = 1.0;
        colors[i * 3 + 2] = 1.0;
      }
    }

    instancedGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    instancedGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    instancedGeo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 1));
    instancedGeo.setAttribute('aBlinkRate', new THREE.InstancedBufferAttribute(blinkRates, 1));
    instancedGeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    instancedGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 25);

    this.dustMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFade: { value: 0 },
        uDiscoPulse: { value: 0 },
      },
      vertexShader: WHITE_BLINK_VERTEX_SHADER,
      fragmentShader: WHITE_BLINK_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.disposables.push(baseGeo, instancedGeo, this.dustMat);

    const mesh = new THREE.Mesh(instancedGeo, this.dustMat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    return mesh;
  }
}
