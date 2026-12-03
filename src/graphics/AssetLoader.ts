import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const MODEL_URLS = {
  LOVE: '/models/love_compressed.glb',
  FIREWORKS: '/models/fireworks_compressed.glb',
} as const;

export class AssetLoader {
  private readonly dracoLoader: DRACOLoader;
  private readonly gltfLoader: GLTFLoader;
  private readonly cache = new Map<string, Promise<GLTF>>();

  constructor(decoderPath = '/draco/') {
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath(decoderPath);
    this.dracoLoader.preload();

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
  }

  load(url: string): Promise<GLTF> {
    const existing = this.cache.get(url);
    if (existing) return existing;

    const promise = this.gltfLoader.loadAsync(url).catch((error) => {
      this.cache.delete(url);
      throw error;
    });
    this.cache.set(url, promise);
    return promise;
  }

  async prewarmAll(): Promise<void> {
    await this.load(MODEL_URLS.LOVE);
  }

  dispose(): void {
    this.dracoLoader.dispose();
    this.cache.clear();
  }
}
