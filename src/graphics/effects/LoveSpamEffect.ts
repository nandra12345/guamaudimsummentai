import * as THREE from 'three';
import type { GestureType, NormalizedPoint } from '../../config/constants';
import { AssetLoader, MODEL_URLS } from '../AssetLoader';
import type { EffectContext, IEffect } from './IEffect';

export interface LoveSpamHooks {
  onHeartSpawn?: () => void;
}

interface HeartParticle {
  alive: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  spreadDirX: number;
  targetBuoyancy: number;
  vz: number;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  rotY: number;
  rotSpeed: number;
  targetScale: number;
}

const POOL_CAPACITY = 120;
const BASE_UNIT_SCALE = 0.36; // Medium, balanced heart size
const SPAWN_RATE_PER_SEC = 9.5;
const SPAWN_INTERVAL = 1 / SPAWN_RATE_PER_SEC;
const MAX_SPAWN_DURATION_SEC = 3.0;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export class LoveSpamEffect implements IEffect {
  readonly type: GestureType = 'LOVE';

  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private heartInstanced: THREE.InstancedMesh | null = null;
  private marbleInstanced: THREE.InstancedMesh | null = null;

  private readonly particles: HeartParticle[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private spawning = false;
  private activeElapsed = 0;
  private spawnTimer = 0;
  private spawnCounter = 0;
  private ready = false;

  constructor(
    private readonly assetLoader: AssetLoader,
    private readonly hooks: LoveSpamHooks = {}
  ) {
    for (let i = 0; i < POOL_CAPACITY; i++) {
      this.particles.push({
        alive: false,
        age: 0,
        maxAge: 2.7,
        pos: new THREE.Vector3(),
        spreadDirX: 0,
        targetBuoyancy: 1.35,
        vz: 1.55,
        swayAmp: 0.25,
        swayFreq: 2.4,
        swayPhase: 0,
        rotY: 0,
        rotSpeed: 1.0,
        targetScale: 1,
      });
    }
  }

  async init(scene: THREE.Scene, camera: THREE.PerspectiveCamera): Promise<void> {
    this.scene = scene;
    this.camera = camera;

    const gltf = await this.assetLoader.load(MODEL_URLS.LOVE);
    gltf.scene.updateMatrixWorld(true);

    let heartSource: THREE.Mesh | null = null;
    let marbleSource: THREE.Mesh | null = null;

    gltf.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const name = obj.name.toLowerCase();
      if (name.includes('marble') || (obj.material instanceof THREE.Material && obj.material.transparent)) {
        marbleSource = obj;
      } else {
        heartSource = obj;
      }
    });

    if (!heartSource) {
      throw new Error('Heart mesh not found inside love_compressed.glb');
    }

    const bakedHeartGeo = this.bakeNormalizedGeometry(heartSource, 0.0115);
    const heartMat = this.buildHeartMaterial((heartSource as THREE.Mesh).material);
    this.heartInstanced = new THREE.InstancedMesh(bakedHeartGeo, heartMat, POOL_CAPACITY);
    this.heartInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.heartInstanced.frustumCulled = false;
    this.heartInstanced.renderOrder = 5;
    this.heartInstanced.visible = false;
    this.scene.add(this.heartInstanced);
    this.disposables.push(bakedHeartGeo, heartMat);

    if (marbleSource) {
      const bakedMarbleGeo = this.bakeNormalizedGeometry(marbleSource, 0.01);
      const marbleMat = this.buildMarbleMaterial((marbleSource as THREE.Mesh).material);
      this.marbleInstanced = new THREE.InstancedMesh(bakedMarbleGeo, marbleMat, POOL_CAPACITY);
      this.marbleInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.marbleInstanced.frustumCulled = false;
      this.marbleInstanced.renderOrder = 6;
      this.marbleInstanced.visible = false;
      this.scene.add(this.marbleInstanced);
      this.disposables.push(bakedMarbleGeo, marbleMat);
    }

    this.hideAllInstances();
    this.ready = true;
  }

  start(context: EffectContext): void {
    if (!this.ready) return;
    this.spawning = true;
    this.activeElapsed = 0;
    this.spawnTimer = 0;

    if (this.heartInstanced) this.heartInstanced.visible = true;
    if (this.marbleInstanced) this.marbleInstanced.visible = true;

    const anchor = this.resolveSpawnWorld(context.anchor);
    for (let i = 0; i < 4; i++) {
      this.spawnOne(anchor);
    }
    this.syncInstanceMatrices();
  }

  update(dtSeconds: number, _elapsedSeconds: number, context: EffectContext): void {
    if (!this.ready) return;

    if (this.spawning) {
      this.activeElapsed += dtSeconds;

      // Stop spawning after 3s, while letting already-spawned hearts finish floating away naturally
      if (this.activeElapsed >= MAX_SPAWN_DURATION_SEC) {
        this.spawning = false;
      } else {
        this.spawnTimer += dtSeconds;
        const anchor = this.resolveSpawnWorld(context.anchor);
        while (this.spawnTimer >= SPAWN_INTERVAL) {
          this.spawnTimer -= SPAWN_INTERVAL;
          this.spawnOne(anchor);
        }
      }
    }

    let anyAlive = false;
    for (const p of this.particles) {
      if (!p.alive) continue;
      p.age += dtSeconds;
      if (p.age >= p.maxAge) {
        p.alive = false;
        continue;
      }
      anyAlive = true;

      // Stage 1 (0..0.35s): emerge forward (+Z) out of center of hand-heart hole
      // Stage 2 (>0.35s): fan out widely & rise like released helium balloons
      const release = smoothstep(0.28, 0.85, p.age);

      p.pos.z += p.vz * dtSeconds;
      p.vz *= Math.exp(-1.35 * dtSeconds);

      const vx =
        p.spreadDirX * (0.22 + release * 1.15) + Math.sin(p.age * p.swayFreq + p.swayPhase) * p.swayAmp;
      const vy = 0.15 + release * p.targetBuoyancy;

      p.pos.x += vx * dtSeconds;
      p.pos.y += vy * dtSeconds;
      p.rotY += p.rotSpeed * dtSeconds;
    }

    if (!anyAlive && !this.spawning) {
      this.hideAllInstances();
      if (this.heartInstanced) this.heartInstanced.visible = false;
      if (this.marbleInstanced) this.marbleInstanced.visible = false;
      return;
    }

    this.syncInstanceMatrices();
  }

  stop(): void {
    // Only disable spawning of new hearts; already-emerged hearts continue rising naturally
    this.spawning = false;
  }

  isActive(): boolean {
    if (this.spawning) return true;
    return this.particles.some((p) => p.alive);
  }

  dispose(): void {
    if (this.heartInstanced) this.scene?.remove(this.heartInstanced);
    if (this.marbleInstanced) this.scene?.remove(this.marbleInstanced);
    this.heartInstanced?.dispose();
    this.marbleInstanced?.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }

  private bakeNormalizedGeometry(mesh: THREE.Mesh, uniformScale: number): THREE.BufferGeometry {
    const geo = mesh.geometry.clone();
    geo.applyMatrix4(mesh.matrixWorld);
    geo.scale(uniformScale, uniformScale, uniformScale);
    geo.computeVertexNormals();
    return geo;
  }

  private buildHeartMaterial(sourceMat: THREE.Material | THREE.Material[]): THREE.MeshPhysicalMaterial {
    const src = Array.isArray(sourceMat) ? sourceMat[0] : sourceMat;
    const std = src as THREE.MeshStandardMaterial | undefined;
    return new THREE.MeshPhysicalMaterial({
      color: 0xff2845,
      map: std?.map ?? null,
      roughness: 0.16,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.1,
      emissive: new THREE.Color(0xe11d48),
      emissiveIntensity: 0.65,
      side: THREE.DoubleSide,
    });
  }

  private buildMarbleMaterial(sourceMat: THREE.Material | THREE.Material[]): THREE.MeshPhysicalMaterial {
    const src = Array.isArray(sourceMat) ? sourceMat[0] : sourceMat;
    const std = src as THREE.MeshStandardMaterial | undefined;
    return new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: std?.map ?? null,
      transparent: true,
      opacity: 0.14,
      roughness: 0.05,
      metalness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 0.9,
      depthWrite: false,
      side: THREE.FrontSide,
    });
  }

  private resolveSpawnWorld(anchor?: NormalizedPoint): THREE.Vector3 {
    if (!this.camera) return new THREE.Vector3(0, -0.05, -0.1);
    const pt = anchor ?? { x: 0.5, y: 0.52 };
    const ndcX = pt.x * 2 - 1;
    const ndcY = -(pt.y * 2 - 1);
    const vec = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(this.camera);
    const dir = vec.sub(this.camera.position).normalize();
    const targetZ = -0.1;
    const distance = (targetZ - this.camera.position.z) / (dir.z || -1);
    return this.camera.position.clone().add(dir.multiplyScalar(distance));
  }

  private spawnOne(origin: THREE.Vector3): void {
    const slot = this.particles.find((p) => !p.alive) ?? this.oldestParticle();
    slot.alive = true;
    slot.age = 0;
    slot.maxAge = 2.4 + Math.random() * 0.9;

    slot.pos.set(
      origin.x + (Math.random() - 0.5) * 0.12,
      origin.y + (Math.random() - 0.5) * 0.1,
      origin.z + (Math.random() - 0.5) * 0.1
    );
    slot.vz = 1.35 + Math.random() * 0.95;

    const side = Math.random() > 0.5 ? 1 : -1;
    slot.spreadDirX = side * (0.45 + Math.random() * 1.15);
    slot.targetBuoyancy = 1.05 + Math.random() * 0.95;

    slot.swayAmp = 0.22 + Math.random() * 0.32;
    slot.swayFreq = 2.1 + Math.random() * 1.6;
    slot.swayPhase = Math.random() * Math.PI * 2;
    slot.rotY = (Math.random() - 0.5) * 0.5;
    slot.rotSpeed = (Math.random() > 0.5 ? 1 : -1) * (0.65 + Math.random() * 1.0);
    slot.targetScale = (0.68 + Math.random() * 0.56) * BASE_UNIT_SCALE;

    this.spawnCounter++;
    if (this.spawnCounter % 2 === 1) {
      this.hooks.onHeartSpawn?.();
    }
  }

  private oldestParticle(): HeartParticle {
    let oldest = this.particles[0]!;
    for (const p of this.particles) {
      if (p.age > oldest.age) oldest = p;
    }
    return oldest;
  }

  private syncInstanceMatrices(): void {
    for (let i = 0; i < POOL_CAPACITY; i++) {
      const p = this.particles[i]!;
      if (!p.alive) {
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
      } else {
        const lifeT = p.age / p.maxAge;
        const popIn = Math.min(1, p.age / 0.22);
        const popEase = 0.3 + 0.7 * Math.sin(popIn * Math.PI * 0.5);
        const fadeOut = lifeT > 0.78 ? Math.max(0, (1 - lifeT) / 0.22) : 1;
        const s = p.targetScale * popEase * fadeOut;

        const release = smoothstep(0.28, 0.85, p.age);
        const leanZ = -p.spreadDirX * release * 0.14;

        this.dummy.position.copy(p.pos);
        this.dummy.rotation.set(0, p.rotY, leanZ);
        this.dummy.scale.set(s, s, s);
        this.dummy.updateMatrix();
      }

      this.heartInstanced?.setMatrixAt(i, this.dummy.matrix);
      this.marbleInstanced?.setMatrixAt(i, this.dummy.matrix);
    }

    if (this.heartInstanced) this.heartInstanced.instanceMatrix.needsUpdate = true;
    if (this.marbleInstanced) this.marbleInstanced.instanceMatrix.needsUpdate = true;
  }

  private hideAllInstances(): void {
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    for (let i = 0; i < POOL_CAPACITY; i++) {
      this.heartInstanced?.setMatrixAt(i, this.dummy.matrix);
      this.marbleInstanced?.setMatrixAt(i, this.dummy.matrix);
    }
    if (this.heartInstanced) this.heartInstanced.instanceMatrix.needsUpdate = true;
    if (this.marbleInstanced) this.marbleInstanced.instanceMatrix.needsUpdate = true;
  }
}
