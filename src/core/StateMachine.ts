import { TIMING, type AppState, type GestureType, type NormalizedPoint } from '../config/constants';
import type { EventBus } from './EventBus';

export class StateMachine {
  private state: AppState = 'IDLE';
  private candidateGesture: GestureType | null = null;
  private activeGesture: GestureType | null = null;
  private chargeElapsedMs = 0;
  private activeElapsedMs = 0;
  private graceElapsedMs = 0;
  private cooldownElapsedMs = 0;
  private retriggerBlockedGesture: GestureType | null = null;
  private unlockElapsedMs = 0;
  private lastAnchor: NormalizedPoint | undefined;

  constructor(private readonly eventBus: EventBus) {}

  getState(): AppState {
    return this.state;
  }

  getActiveGesture(): GestureType | null {
    return this.activeGesture;
  }

  getCandidateGesture(): GestureType | null {
    return this.candidateGesture;
  }

  getChargeProgress(): number {
    if (this.state === 'ACTIVE') return 1;
    if (this.state !== 'CHARGING') return 0;
    return Math.min(1, this.chargeElapsedMs / TIMING.CHARGE_DURATION_MS);
  }

  getLastAnchor(): NormalizedPoint | undefined {
    return this.lastAnchor;
  }

  update(dtMs: number, detectedGesture: GestureType | null, anchor?: NormalizedPoint): void {
    const clampedDt = Math.min(Math.max(dtMs, 0), 100);

    // Require user to release a duration-capped gesture (LOVE) before re-forming it
    if (this.retriggerBlockedGesture !== null) {
      if (detectedGesture === this.retriggerBlockedGesture) {
        this.unlockElapsedMs = 0;
      } else {
        this.unlockElapsedMs += clampedDt;
        if (this.unlockElapsedMs >= TIMING.RETRIGGER_RESET_MS) {
          this.retriggerBlockedGesture = null;
          this.unlockElapsedMs = 0;
        }
      }
    }

    const effectiveGesture =
      detectedGesture !== null && detectedGesture === this.retriggerBlockedGesture
        ? null
        : detectedGesture;

    switch (this.state) {
      case 'IDLE': {
        if (effectiveGesture !== null) {
          this.startCharging(effectiveGesture, clampedDt, anchor);
        }
        break;
      }

      case 'CHARGING': {
        if (effectiveGesture === this.candidateGesture && effectiveGesture !== null) {
          this.graceElapsedMs = 0;
          this.chargeElapsedMs += clampedDt;
          if (anchor) this.lastAnchor = anchor;

          const progress = Math.min(1, this.chargeElapsedMs / TIMING.CHARGE_DURATION_MS);
          this.eventBus.emit('charge:progress', { gesture: effectiveGesture, progress });

          if (this.chargeElapsedMs >= TIMING.CHARGE_DURATION_MS) {
            this.activate(effectiveGesture);
          }
        } else if (effectiveGesture === null) {
          this.graceElapsedMs += clampedDt;
          if (this.graceElapsedMs >= TIMING.GRACE_PERIOD_MS) {
            this.transitionTo('IDLE', null, 0);
            this.candidateGesture = null;
            this.chargeElapsedMs = 0;
            this.graceElapsedMs = 0;
            this.lastAnchor = undefined;
          }
        } else {
          this.startCharging(effectiveGesture, clampedDt, anchor);
        }
        break;
      }

      case 'ACTIVE': {
        this.activeElapsedMs += clampedDt;

        // Love plays for 3 seconds total, then vanishes until the user releases & forms Love again
        if (this.activeGesture === 'LOVE' && this.activeElapsedMs >= TIMING.LOVE_MAX_DURATION_MS) {
          this.retriggerBlockedGesture = 'LOVE';
          this.unlockElapsedMs = 0;
          this.finishActiveIntoCooldown();
          break;
        }

        if (effectiveGesture === this.activeGesture) {
          this.graceElapsedMs = 0;
          if (anchor) this.lastAnchor = anchor;
        } else {
          this.graceElapsedMs += clampedDt;
          if (this.graceElapsedMs >= TIMING.GRACE_PERIOD_MS) {
            this.finishActiveIntoCooldown();
          }
        }
        break;
      }

      case 'COOLDOWN': {
        this.cooldownElapsedMs += clampedDt;
        if (this.cooldownElapsedMs >= TIMING.COOLDOWN_DURATION_MS) {
          this.cooldownElapsedMs = 0;
          this.transitionTo('IDLE', null, 0);
        }
        break;
      }
    }
  }

  reset(): void {
    if (this.state === 'ACTIVE' && this.activeGesture !== null) {
      this.eventBus.emit('effect:stop', { gesture: this.activeGesture });
    }
    const prev = this.state;
    this.state = 'IDLE';
    this.candidateGesture = null;
    this.activeGesture = null;
    this.chargeElapsedMs = 0;
    this.activeElapsedMs = 0;
    this.graceElapsedMs = 0;
    this.cooldownElapsedMs = 0;
    this.retriggerBlockedGesture = null;
    this.unlockElapsedMs = 0;
    this.lastAnchor = undefined;

    if (prev !== 'IDLE') {
      this.eventBus.emit('state:changed', {
        previous: prev,
        current: 'IDLE',
        gesture: null,
        progress: 0,
      });
    }
  }

  private finishActiveIntoCooldown(): void {
    const stoppedGesture = this.activeGesture;
    this.activeGesture = null;
    this.candidateGesture = null;
    this.chargeElapsedMs = 0;
    this.activeElapsedMs = 0;
    this.graceElapsedMs = 0;
    this.cooldownElapsedMs = 0;
    this.lastAnchor = undefined;

    this.eventBus.emit('effect:stop', { gesture: stoppedGesture });
    this.transitionTo('COOLDOWN', null, 0);
  }

  private startCharging(gesture: GestureType, initialDtMs: number, anchor?: NormalizedPoint): void {
    this.candidateGesture = gesture;
    this.chargeElapsedMs = initialDtMs;
    this.graceElapsedMs = 0;
    this.lastAnchor = anchor;
    const progress = Math.min(1, this.chargeElapsedMs / TIMING.CHARGE_DURATION_MS);

    this.transitionTo('CHARGING', gesture, progress);
    this.eventBus.emit('charge:progress', { gesture, progress });
  }

  private activate(gesture: GestureType): void {
    this.activeGesture = gesture;
    this.activeElapsedMs = 0;
    this.graceElapsedMs = 0;
    this.transitionTo('ACTIVE', gesture, 1);
    this.eventBus.emit('effect:trigger', {
      gesture,
      anchor: this.lastAnchor,
    });
  }

  private transitionTo(next: AppState, gesture: GestureType | null, progress: number): void {
    const previous = this.state;
    this.state = next;
    this.eventBus.emit('state:changed', {
      previous,
      current: next,
      gesture,
      progress,
    });
  }
}
