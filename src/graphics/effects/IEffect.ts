import type * as THREE from 'three';
import type { GestureType, NormalizedPoint } from '../../config/constants';

export interface PersonBounds {
  detected: boolean;
  /** Viewport-normalized X center of person [0..1] (0.5 = center). */
  centerX: number;
  /** Viewport-normalized top of head Y [0..1] (0 = top). */
  headTopY: number;
  /** Viewport-normalized shoulder width [0..1]. */
  shoulderWidth: number;
}

export interface EffectContext {
  anchor?: NormalizedPoint;
  personBounds?: PersonBounds;
  viewportWidth: number;
  viewportHeight: number;
  mirrored: boolean;
}

export interface IEffect {
  readonly type: GestureType;
  init(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void | Promise<void>;
  start(context: EffectContext): void;
  update(dtSeconds: number, elapsedSeconds: number, context: EffectContext): void;
  stop(): void;
  dispose(): void;
  isActive(): boolean;
}
