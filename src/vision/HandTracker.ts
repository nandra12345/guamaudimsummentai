import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { VISION_THRESHOLDS, type NormalizedPoint } from '../config/constants';
import type { EventBus } from '../core/EventBus';
import {
  classifyGesture,
  type GestureClassificationResult,
  type HandLandmarks,
} from './GestureClassifier';

export interface HandTrackingFrame {
  classification: GestureClassificationResult;
  hands: HandLandmarks[];
  handCount: number;
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private initializing: Promise<void> | null = null;
  private lastVideoTime = -1;
  private lastTimestampMs = 0;
  private lastFrame: HandTrackingFrame = {
    classification: { gesture: null, confidence: 0 },
    hands: [],
    handCount: 0,
  };

  constructor(private readonly eventBus?: EventBus) {}

  async init(): Promise<void> {
    if (this.landmarker) return;
    if (this.initializing) return this.initializing;

    this.initializing = (async () => {
      const vision = await FilesetResolver.forVisionTasks('/wasm');
      const baseOptions = {
        modelAssetPath: '/models/hand_landmarker.task',
      };

      const options = {
        runningMode: 'VIDEO' as const,
        numHands: VISION_THRESHOLDS.NUM_HANDS,
        minHandDetectionConfidence: VISION_THRESHOLDS.MIN_DETECTION_CONFIDENCE,
        minHandPresenceConfidence: VISION_THRESHOLDS.MIN_PRESENCE_CONFIDENCE,
        minTrackingConfidence: VISION_THRESHOLDS.MIN_TRACKING_CONFIDENCE,
      };

      try {
        this.landmarker = await HandLandmarker.createFromOptions(vision, {
          ...options,
          baseOptions: { ...baseOptions, delegate: 'GPU' },
        });
      } catch {
        // Fallback smoothly to CPU delegate if WebGL delegate fails on specific driver
        this.landmarker = await HandLandmarker.createFromOptions(vision, {
          ...options,
          baseOptions: { ...baseOptions, delegate: 'CPU' },
        });
      }
    })();

    try {
      await this.initializing;
    } finally {
      this.initializing = null;
    }
  }

  isReady(): boolean {
    return this.landmarker !== null;
  }

  processVideoFrame(
    video: HTMLVideoElement,
    mirrored: boolean,
    nowMs = performance.now()
  ): HandTrackingFrame {
    if (
      !this.landmarker ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      return {
        classification: { gesture: null, confidence: 0 },
        hands: [],
        handCount: 0,
      };
    }

    // Avoid redundant MediaPipe inference when webcam runs at 30fps inside a 60fps rAF loop
    if (video.currentTime === this.lastVideoTime) {
      return this.lastFrame;
    }
    this.lastVideoTime = video.currentTime;

    const timestampMs = Math.max(this.lastTimestampMs + 1, Math.round(nowMs));
    this.lastTimestampMs = timestampMs;

    const result = this.landmarker.detectForVideo(video, timestampMs);
    const rawHands = result.landmarks ?? [];

    const mappedHands: HandLandmarks[] = rawHands.map((hand) =>
      hand.map((lm) => ({
        x: mirrored ? 1 - lm.x : lm.x,
        y: lm.y,
        z: lm.z,
      }))
    );

    const aspect = video.videoWidth / Math.max(1, video.videoHeight);
    const classification = classifyGesture(mappedHands, aspect);

    this.lastFrame = {
      classification,
      hands: mappedHands,
      handCount: mappedHands.length,
    };

    this.eventBus?.emit('gesture:frame', {
      gesture: classification.gesture,
      confidence: classification.confidence,
      anchor: classification.anchor as NormalizedPoint | undefined,
      timestamp: timestampMs,
    });

    return this.lastFrame;
  }

  dispose(): void {
    this.landmarker?.close();
    this.landmarker = null;
    this.lastVideoTime = -1;
  }
}
