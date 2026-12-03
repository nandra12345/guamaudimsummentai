import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CAMERA_CONFIG, GRAPHICS_CONFIG, type GestureType, type NormalizedPoint } from '../config/constants';
import type { EventBus } from '../core/EventBus';
import type { EffectContext, IEffect, PersonBounds } from './effects/IEffect';

export class SceneManager {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly effects = new Map<GestureType, IEffect>();

  private activeEffect: IEffect | null = null;
  private elapsedSeconds = 0;
  private viewportWidth: number;
  private viewportHeight: number;
  private latestAnchor: NormalizedPoint | undefined;
  private latestPersonBounds: PersonBounds | undefined;
  private mirrored: boolean = CAMERA_CONFIG.MIRRORED;

  private readonly unsubscribers: Array<() => void> = [];
  private readonly resizeObserver: ResizeObserver | null = null;
  private readonly handleWindowResize = (): void => this.resize();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly eventBus: EventBus
  ) {
    this.viewportWidth = canvas.clientWidth || window.innerWidth;
    this.viewportHeight = canvas.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      GRAPHICS_CONFIG.CAMERA_FOV,
      this.viewportWidth / Math.max(1, this.viewportHeight),
      GRAPHICS_CONFIG.CAMERA_NEAR,
      GRAPHICS_CONFIG.CAMERA_FAR
    );
    this.camera.position.set(0, 0, GRAPHICS_CONFIG.CAMERA_Z);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, GRAPHICS_CONFIG.MAX_PIXEL_RATIO));
    this.renderer.setSize(this.viewportWidth, this.viewportHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.setupLighting();

    const pixelRatio = this.renderer.getPixelRatio();
    const renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(this.viewportWidth * pixelRatio)),
      Math.max(1, Math.floor(this.viewportHeight * pixelRatio)),
      {
        type: THREE.HalfFloatType,
        samples: 2,
      }
    );

    this.composer = new EffectComposer(this.renderer, renderTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(this.viewportWidth, this.viewportHeight);

    const renderPass = new RenderPass(this.scene, this.camera, null, new THREE.Color(0x000000), 0);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.viewportWidth, this.viewportHeight),
      GRAPHICS_CONFIG.BLOOM_STRENGTH,
      GRAPHICS_CONFIG.BLOOM_RADIUS,
      GRAPHICS_CONFIG.BLOOM_THRESHOLD
    );
    // Enabled selectively when effects that need neon glow (e.g. Fireworks) are running
    this.bloomPass.enabled = false;

    const outputPass = new OutputPass();

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas);
    }
    window.addEventListener('resize', this.handleWindowResize);

    this.bindEvents();
  }

  async registerEffect(effect: IEffect): Promise<void> {
    this.effects.set(effect.type, effect);
    await effect.init(this.scene, this.camera);
  }

  getScene(): THREE.Scene {
    return this.scene;
  }

  getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  setBloomEnabled(enabled: boolean): void {
    this.bloomPass.enabled = enabled;
  }

  setBloomParams(strength: number, radius: number, threshold: number): void {
    this.bloomPass.strength = strength;
    this.bloomPass.radius = radius;
    this.bloomPass.threshold = threshold;
  }

  setPersonBounds(bounds: PersonBounds): void {
    this.latestPersonBounds = bounds;
  }

  /**
   * Projects normalized screen coordinates [0..1] (with top-left origin) into 3D world space at target Z.
   */
  normalizedToWorld(point: NormalizedPoint, targetZ = 0): THREE.Vector3 {
    const ndcX = point.x * 2 - 1;
    const ndcY = -(point.y * 2 - 1);
    const vec = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(this.camera);
    const dir = vec.sub(this.camera.position).normalize();
    const distance = (targetZ - this.camera.position.z) / (dir.z || -1);
    return this.camera.position.clone().add(dir.multiplyScalar(distance));
  }

  update(dtMs: number): void {
    const dtSeconds = Math.min(Math.max(dtMs, 0), 100) / 1000;
    this.elapsedSeconds += dtSeconds;

    const context: EffectContext = {
      anchor: this.latestAnchor,
      personBounds: this.latestPersonBounds,
      viewportWidth: this.viewportWidth,
      viewportHeight: this.viewportHeight,
      mirrored: this.mirrored,
    };

    for (const effect of this.effects.values()) {
      if (effect.isActive()) {
        effect.update(dtSeconds, this.elapsedSeconds, context);
      }
    }

    if (this.bloomPass.enabled && (!this.activeEffect || !this.activeEffect.isActive())) {
      this.bloomPass.enabled = false;
    }

    // Use lightweight direct render when no bloom-heavy effect is active, composer when bloom is enabled
    if (this.bloomPass.enabled) {
      this.composer.render(dtSeconds);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  resize(): void {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    if (width <= 0 || height <= 0) return;

    this.viewportWidth = width;
    this.viewportHeight = height;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    const pixelRatio = Math.min(window.devicePixelRatio || 1, GRAPHICS_CONFIG.MAX_PIXEL_RATIO);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
  }

  dispose(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers.length = 0;

    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.handleWindowResize);

    for (const effect of this.effects.values()) {
      effect.dispose();
    }
    this.effects.clear();

    this.bloomPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }

  private setupLighting(): void {
    const ambient = new THREE.AmbientLight(0xffffff, 0.75);
    this.scene.add(ambient);

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e1b4b, 0.85);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1f2, 1.8);
    keyLight.position.set(3, 5, 6);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 1.1);
    rimLight.position.set(-4, 2, -3);
    this.scene.add(rimLight);
  }

  private bindEvents(): void {
    this.unsubscribers.push(
      this.eventBus.on('camera:ready', ({ mirrored }) => {
        this.mirrored = mirrored;
      }),
      this.eventBus.on('gesture:frame', ({ anchor }) => {
        if (anchor) {
          this.latestAnchor = anchor;
        }
      }),
      this.eventBus.on('effect:trigger', ({ gesture, anchor }) => {
        if (anchor) {
          this.latestAnchor = anchor;
        }
        if (this.activeEffect && this.activeEffect.type !== gesture) {
          this.activeEffect.stop();
        }
        const nextEffect = this.effects.get(gesture) ?? null;
        this.activeEffect = nextEffect;

        if (gesture === 'NEON_LASER') {
          this.setBloomParams(0.58, 0.54, 0.66);
          this.bloomPass.enabled = true;
        } else if (gesture === 'LOVE') {
          this.setBloomParams(0.42, 0.52, 0.68);
          this.bloomPass.enabled = true;
        } else {
          this.bloomPass.enabled = false;
        }

        if (nextEffect) {
          nextEffect.start({
            anchor: this.latestAnchor,
            personBounds: this.latestPersonBounds,
            viewportWidth: this.viewportWidth,
            viewportHeight: this.viewportHeight,
            mirrored: this.mirrored,
          });
        }
      }),
      this.eventBus.on('effect:stop', () => {
        if (this.activeEffect) {
          this.activeEffect.stop();
        }
      })
    );
  }
}
