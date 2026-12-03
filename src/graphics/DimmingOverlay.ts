import { DIMMING, TIMING, type AppState, type GestureType } from '../config/constants';
import type { EventBus } from '../core/EventBus';

export class DimmingOverlay {
  private currentBrightness: number = DIMMING.IDLE_BRIGHTNESS;
  private targetBrightness: number = DIMMING.IDLE_BRIGHTNESS;
  private currentVignetteOpacity: number = DIMMING.VIGNETTE_IDLE_OPACITY;
  private targetVignetteOpacity: number = DIMMING.VIGNETTE_IDLE_OPACITY;
  private activeGesture: GestureType | null = null;
  private flashBoost = 0;
  private flashTintStrength = 0;
  private discoBoost = 0;
  private discoRgb = '192, 38, 211';
  private unsubscribeState?: () => void;

  constructor(
    private readonly videoElement: HTMLVideoElement,
    private readonly overlayElement: HTMLElement,
    private readonly eventBus: EventBus
  ) {
    this.overlayElement.style.background = `radial-gradient(circle at center, rgba(5, 8, 15, 0) 42%, ${DIMMING.VIGNETTE_MID_COLOR} 72%, ${DIMMING.VIGNETTE_EDGE_COLOR} 100%)`;
    this.overlayElement.style.opacity = '0';
    this.applyStyles();

    this.unsubscribeState = this.eventBus.on('state:changed', ({ current, gesture }) => {
      this.onStateChange(current, gesture);
    });
  }

  private onStateChange(state: AppState, gesture: GestureType | null): void {
    if (state === 'CHARGING' || state === 'ACTIVE') {
      this.activeGesture = gesture;
      this.targetBrightness = gesture
        ? DIMMING.GESTURE_BRIGHTNESS[gesture]
        : DIMMING.ACTIVE_BRIGHTNESS;
      this.targetVignetteOpacity = DIMMING.VIGNETTE_ACTIVE_OPACITY;
    } else {
      this.activeGesture = null;
      this.targetBrightness = DIMMING.IDLE_BRIGHTNESS;
      this.targetVignetteOpacity = DIMMING.VIGNETTE_IDLE_OPACITY;
      this.flashBoost = 0;
      this.flashTintStrength = 0;
      this.discoBoost = 0;
    }
  }

  setLightningFlash(boost: number): void {
    this.flashBoost = Math.max(0, Math.min(0.45, boost));
    this.flashTintStrength = this.flashBoost;
  }

  setDiscoPulse(boost: number, rgb = '192, 38, 211'): void {
    this.discoBoost = Math.max(0, Math.min(0.18, boost));
    this.discoRgb = rgb;
  }

  update(dtMs: number): void {
    const dtSec = Math.min(Math.max(dtMs, 0), 100) / 1000;
    const tau = TIMING.DIMMING_TRANSITION_MS / 3000;
    const alpha = 1 - Math.exp(-dtSec / Math.max(tau, 0.01));

    const nextBrightness =
      this.currentBrightness + (this.targetBrightness - this.currentBrightness) * alpha;
    const nextVignette =
      this.currentVignetteOpacity + (this.targetVignetteOpacity - this.currentVignetteOpacity) * alpha;

    const changed =
      Math.abs(nextBrightness - this.currentBrightness) > 0.0005 ||
      Math.abs(nextVignette - this.currentVignetteOpacity) > 0.0005 ||
      this.flashBoost > 0.0005 ||
      this.discoBoost > 0.0005;

    this.currentBrightness =
      Math.abs(this.targetBrightness - nextBrightness) < 0.0005 ? this.targetBrightness : nextBrightness;
    this.currentVignetteOpacity =
      Math.abs(this.targetVignetteOpacity - nextVignette) < 0.0005 ? this.targetVignetteOpacity : nextVignette;

    if (changed) {
      this.applyStyles();
    }
  }

  getCurrentBrightness(): number {
    return this.currentBrightness;
  }

  dispose(): void {
    this.unsubscribeState?.();
    this.videoElement.style.filter = '';
    this.overlayElement.style.opacity = '0';
  }

  private applyStyles(): void {
    const effectiveBrightness = Math.min(1.25, this.currentBrightness + this.flashBoost + this.discoBoost);
    this.videoElement.style.filter = `brightness(${effectiveBrightness.toFixed(4)})`;

    const edgeColor = this.activeGesture
      ? DIMMING.GESTURE_VIGNETTE_EDGE[this.activeGesture]
      : DIMMING.VIGNETTE_EDGE_COLOR;

    if (this.flashTintStrength > 0.001) {
      const tintAlpha = (this.flashTintStrength * 0.28).toFixed(3);
      this.overlayElement.style.background = `radial-gradient(circle at center, rgba(204, 228, 255, ${tintAlpha}) 0%, rgba(5, 8, 15, 0.08) 72%, ${edgeColor} 100%)`;
      this.overlayElement.style.opacity = Math.max(this.currentVignetteOpacity, 0.85).toFixed(3);
    } else if (this.discoBoost > 0.001) {
      const pulseAlpha = Math.min(0.32, this.discoBoost * 2.1).toFixed(3);
      this.overlayElement.style.background = `radial-gradient(circle at center, rgba(${this.discoRgb}, ${(this.discoBoost * 0.65).toFixed(3)}) 0%, rgba(2, 4, 10, 0.22) 66%, rgba(${this.discoRgb}, ${pulseAlpha}) 100%)`;
      this.overlayElement.style.opacity = Math.max(this.currentVignetteOpacity, 0.92).toFixed(3);
    } else {
      const midAlpha = this.activeGesture === 'NEON_LASER' ? 'rgba(2, 4, 10, 0.28)' : DIMMING.VIGNETTE_MID_COLOR;
      this.overlayElement.style.background = `radial-gradient(circle at center, rgba(5, 8, 15, 0) 38%, ${midAlpha} 70%, ${edgeColor} 100%)`;
      this.overlayElement.style.opacity = this.currentVignetteOpacity.toFixed(3);
    }
  }
}
