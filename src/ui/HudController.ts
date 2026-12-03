import { DIMMING, GESTURE_META, type AppState, type GestureType } from '../config/constants';
import type { CameraDeviceInfo, EventBus } from '../core/EventBus';

export interface HudCallbacks {
  onToggleCamera: () => Promise<void>;
  onSelectCamera: (deviceId: string) => Promise<void>;
  onToggleAudio: () => void;
  onUnlockAudio: () => void;
  onPreviewGesture: (gesture: GestureType | null) => void;
}

const RING_RADIUS = 10;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export class HudController {
  private readonly unsubscribers: Array<() => void> = [];
  private pillDotEl!: HTMLSpanElement;
  private pillIconEl!: HTMLSpanElement;
  private pillTitleEl!: HTMLSpanElement;
  private pillSubtitleEl!: HTMLSpanElement;
  private ringSvgEl!: SVGSVGElement;
  private ringProgressEl!: SVGCircleElement;
  private cameraBtnEl!: HTMLButtonElement;
  private audioBtnEl!: HTMLButtonElement;
  private guideBtnEl!: HTMLButtonElement;
  private guidePanelEl!: HTMLDivElement;
  private cameraSelectEl!: HTMLSelectElement;
  private errorBannerEl!: HTMLDivElement;
  private errorTextEl!: HTMLSpanElement;
  private retryBtnEl!: HTMLButtonElement;

  private guideOpen = false;
  private cameraEnabled = false;
  private visionReady = false;
  private activeCameraLabel = 'Integrated Camera';
  private resolutionText = '';
  private activePreviewGesture: GestureType | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly eventBus: EventBus,
    private readonly callbacks: HudCallbacks
  ) {
    this.render();
    this.bindEvents();
  }

  private render(): void {
    this.root.innerHTML = `
      <div class="relative w-full h-full flex flex-col justify-between p-4 sm:p-6">
        <!-- Top Dynamic Island Pill -->
        <div class="w-full flex flex-col items-center gap-2 pt-1">
          <div
            id="dynamic-island"
            class="ios-glass pointer-events-auto flex items-center gap-3 px-4 py-2 rounded-full transition-all duration-300"
          >
            <div class="relative w-6 h-6 flex items-center justify-center shrink-0">
              <span
                id="pill-dot"
                class="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)] transition-colors duration-200"
              ></span>
              <span id="pill-icon" class="hidden text-base leading-none"></span>
              <svg
                id="pill-ring"
                class="hidden absolute inset-0 w-6 h-6 -rotate-90"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <circle
                  cx="12"
                  cy="12"
                  r="${RING_RADIUS}"
                  fill="none"
                  stroke="rgba(255,255,255,0.2)"
                  stroke-width="2.2"
                ></circle>
                <circle
                  id="pill-ring-progress"
                  cx="12"
                  cy="12"
                  r="${RING_RADIUS}"
                  fill="none"
                  stroke="#ffffff"
                  stroke-width="2.2"
                  stroke-linecap="round"
                  stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
                  stroke-dashoffset="${RING_CIRCUMFERENCE.toFixed(2)}"
                ></circle>
              </svg>
            </div>
            <div class="flex flex-col leading-tight min-w-0">
              <span id="pill-title" class="text-xs font-semibold tracking-wide text-white/95 truncate">
                Menghubungkan Kamera...
              </span>
              <span id="pill-subtitle" class="text-[10px] text-white/60 truncate">
                Lenovo Integrated Camera
              </span>
            </div>
          </div>

          <!-- Camera Error / Permission Banner -->
          <div
            id="camera-error-banner"
            class="hidden ios-glass pointer-events-auto max-w-md px-4 py-2.5 rounded-2xl flex items-center gap-3 text-xs text-rose-200 border-rose-400/30"
          >
            <span id="camera-error-text" class="flex-1">Kamera tidak aktif.</span>
            <button
              id="camera-retry-btn"
              type="button"
              class="px-3 py-1 rounded-full bg-white/15 hover:bg-white/25 text-white font-medium transition cursor-pointer"
            >
              Aktifkan
            </button>
          </div>
        </div>

        <!-- Gesture Guide & Integrated Camera Popover -->
        <div class="w-full flex flex-col items-center gap-3 pb-1">
          <div
            id="guide-panel"
            class="hidden ios-glass pointer-events-auto w-full max-w-sm rounded-3xl p-4 text-white transition-all duration-200"
          >
            <div class="flex items-center justify-between mb-3">
              <div>
                <h2 class="text-sm font-semibold">Panduan Gestur Dua Tangan</h2>
                <p class="text-[11px] text-white/60">Tahan 350ms untuk memicu efek spasial</p>
              </div>
              <span class="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/25">60 FPS AI</span>
            </div>

            <div class="space-y-2 mb-3">
              ${(Object.keys(GESTURE_META) as GestureType[])
                .map((key) => {
                  const meta = GESTURE_META[key];
                  return `
                    <button
                      type="button"
                      data-preview-gesture="${key}"
                      class="w-full text-left flex items-center gap-3 p-2.5 rounded-2xl bg-white/5 hover:bg-white/12 border border-white/8 transition cursor-pointer"
                    >
                      <span class="text-xl w-8 h-8 rounded-xl bg-white/10 flex items-center justify-center shrink-0">${meta.icon}</span>
                      <div class="min-w-0 flex-1">
                        <div class="text-xs font-semibold text-white/95">${meta.label}</div>
                        <div class="text-[11px] text-white/60 leading-snug">${meta.poseHint}</div>
                      </div>
                      <span class="text-[10px] px-2 py-1 rounded-full bg-white/10 text-white/75 shrink-0">Uji</span>
                    </button>
                  `;
                })
                .join('')}
            </div>

            <div class="pt-2.5 border-t border-white/10 flex items-center justify-between gap-2">
              <label for="camera-device-select" class="text-[11px] text-white/65 shrink-0">Kamera:</label>
              <select
                id="camera-device-select"
                class="flex-1 min-w-0 bg-black/40 border border-white/15 rounded-xl px-2.5 py-1.5 text-[11px] text-white/90 outline-none"
              >
                <option value="">Integrated Camera (Otomatis)</option>
              </select>
            </div>
          </div>

          <!-- Bottom Minimal Controls (3 iOS Glass Buttons) -->
          <div class="pointer-events-auto flex items-center gap-3.5">
            <button
              id="btn-camera"
              type="button"
              title="Toggle Kamera"
              aria-label="Toggle Kamera"
              class="ios-glass-button w-12 h-12 rounded-full flex items-center justify-center text-white cursor-pointer"
            >
              ${this.cameraIconSvg(true)}
            </button>
            <button
              id="btn-audio"
              type="button"
              title="Toggle Efek Suara"
              aria-label="Toggle Efek Suara"
              class="ios-glass-button w-12 h-12 rounded-full flex items-center justify-center text-white cursor-pointer"
            >
              ${this.audioIconSvg(false)}
            </button>
            <button
              id="btn-guide"
              type="button"
              title="Panduan Gestur"
              aria-label="Panduan Gestur"
              class="ios-glass-button w-12 h-12 rounded-full flex items-center justify-center text-white cursor-pointer"
            >
              ${this.guideIconSvg()}
            </button>
          </div>
        </div>
      </div>
    `;

    this.pillDotEl = this.root.querySelector('#pill-dot')!;
    this.pillIconEl = this.root.querySelector('#pill-icon')!;
    this.pillTitleEl = this.root.querySelector('#pill-title')!;
    this.pillSubtitleEl = this.root.querySelector('#pill-subtitle')!;
    this.ringSvgEl = this.root.querySelector('#pill-ring')!;
    this.ringProgressEl = this.root.querySelector('#pill-ring-progress')!;
    this.cameraBtnEl = this.root.querySelector('#btn-camera')!;
    this.audioBtnEl = this.root.querySelector('#btn-audio')!;
    this.guideBtnEl = this.root.querySelector('#btn-guide')!;
    this.guidePanelEl = this.root.querySelector('#guide-panel')!;
    this.cameraSelectEl = this.root.querySelector('#camera-device-select')!;
    this.errorBannerEl = this.root.querySelector('#camera-error-banner')!;
    this.errorTextEl = this.root.querySelector('#camera-error-text')!;
    this.retryBtnEl = this.root.querySelector('#camera-retry-btn')!;

    this.cameraBtnEl.addEventListener('click', () => {
      this.callbacks.onUnlockAudio();
      void this.callbacks.onToggleCamera();
    });

    this.audioBtnEl.addEventListener('click', () => {
      this.callbacks.onUnlockAudio();
      this.callbacks.onToggleAudio();
    });

    this.guideBtnEl.addEventListener('click', () => {
      this.callbacks.onUnlockAudio();
      this.toggleGuide();
    });

    this.retryBtnEl.addEventListener('click', () => {
      this.callbacks.onUnlockAudio();
      void this.callbacks.onToggleCamera();
    });

    this.cameraSelectEl.addEventListener('change', () => {
      const selectedId = this.cameraSelectEl.value;
      if (selectedId) {
        void this.callbacks.onSelectCamera(selectedId);
      }
    });

    const previewButtons = this.root.querySelectorAll<HTMLButtonElement>('[data-preview-gesture]');
    previewButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.callbacks.onUnlockAudio();
        const gesture = btn.dataset.previewGesture as GestureType;
        if (this.activePreviewGesture === gesture) {
          this.activePreviewGesture = null;
          this.callbacks.onPreviewGesture(null);
        } else {
          this.activePreviewGesture = gesture;
          this.callbacks.onPreviewGesture(gesture);
        }
        this.updatePreviewButtonStates();
      });
    });
  }

  private bindEvents(): void {
    this.unsubscribers.push(
      this.eventBus.on('camera:ready', ({ deviceLabel, videoWidth, videoHeight }) => {
        this.cameraEnabled = true;
        this.activeCameraLabel = deviceLabel || 'Integrated Camera';
        this.resolutionText = `${videoWidth}×${videoHeight}`;
        this.errorBannerEl.classList.add('hidden');
        this.cameraBtnEl.innerHTML = this.cameraIconSvg(true);
        this.cameraBtnEl.classList.remove('opacity-60');
        this.updateIdlePill();
      }),
      this.eventBus.on('vision:ready', ({ ready }) => {
        this.visionReady = ready;
        if (this.cameraEnabled) {
          this.updateIdlePill();
        }
      }),
      this.eventBus.on('vision:error', ({ message }) => {
        this.errorTextEl.textContent = message;
        this.errorBannerEl.classList.remove('hidden');
      }),
      this.eventBus.on('camera:toggled', ({ enabled }) => {
        this.cameraEnabled = enabled;
        this.cameraBtnEl.innerHTML = this.cameraIconSvg(enabled);
        this.cameraBtnEl.classList.toggle('opacity-60', !enabled);
        if (!enabled) {
          this.pillDotEl.className = 'w-2.5 h-2.5 rounded-full bg-zinc-400';
          this.pillTitleEl.textContent = 'Kamera Dijeda';
          this.pillSubtitleEl.textContent = 'Klik tombol kamera untuk lanjut';
        }
      }),
      this.eventBus.on('camera:devices', ({ devices, activeDeviceId }) => {
        this.populateCameraSelect(devices, activeDeviceId);
      }),
      this.eventBus.on('camera:error', ({ message }) => {
        this.errorTextEl.textContent = message;
        this.errorBannerEl.classList.remove('hidden');
        this.pillDotEl.className = 'w-2.5 h-2.5 rounded-full bg-rose-400';
        this.pillTitleEl.textContent = 'Kamera Tidak Tersedia';
        this.pillSubtitleEl.textContent = 'Izinkan akses Integrated Camera';
      }),
      this.eventBus.on('audio:toggled', ({ muted }) => {
        this.audioBtnEl.innerHTML = this.audioIconSvg(muted);
        this.audioBtnEl.classList.toggle('opacity-65', muted);
      }),
      this.eventBus.on('charge:progress', ({ gesture, progress }) => {
        this.setRingProgress(progress, GESTURE_META[gesture].accentColor);
      }),
      this.eventBus.on('state:changed', ({ current, gesture, progress }) => {
        if ((current === 'COOLDOWN' || current === 'IDLE') && this.activePreviewGesture === 'LOVE') {
          this.activePreviewGesture = null;
          this.updatePreviewButtonStates();
        }
        this.updateStatePill(current, gesture, progress);
      })
    );
  }

  private updateStatePill(state: AppState, gesture: GestureType | null, progress: number): void {
    if (state === 'IDLE' || state === 'COOLDOWN') {
      this.ringSvgEl.classList.add('hidden');
      this.pillIconEl.classList.add('hidden');
      this.pillDotEl.classList.remove('hidden');
      if (this.cameraEnabled) {
        this.updateIdlePill();
      }
      return;
    }

    if (!gesture) return;
    const meta = GESTURE_META[gesture];

    if (state === 'CHARGING') {
      this.pillDotEl.classList.add('hidden');
      this.pillIconEl.classList.remove('hidden');
      this.pillIconEl.textContent = meta.icon;
      this.ringSvgEl.classList.remove('hidden');
      this.setRingProgress(progress, meta.accentColor);
      this.pillTitleEl.textContent = `Mengonfirmasi ${meta.label}...`;
      this.pillSubtitleEl.textContent = 'Tahan pose sejenak (350ms)';
    } else if (state === 'ACTIVE') {
      this.pillDotEl.classList.add('hidden');
      this.ringSvgEl.classList.remove('hidden');
      this.setRingProgress(1, meta.accentColor);
      this.pillIconEl.classList.remove('hidden');
      this.pillIconEl.textContent = meta.icon;
      this.pillTitleEl.textContent = `${meta.effectName} Aktif`;
      const dimPercent = Math.round((1 - DIMMING.GESTURE_BRIGHTNESS[gesture]) * 100);
      this.pillSubtitleEl.textContent = `Dimming sinematik ${dimPercent}% aktif`;
    }
  }

  private updateIdlePill(): void {
    this.pillDotEl.className = this.visionReady
      ? 'w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)] transition-colors duration-200'
      : 'w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.8)] transition-colors duration-200';
    this.pillTitleEl.textContent = this.visionReady
      ? 'Siap Mendeteksi Gestur'
      : 'Memuat AI & Aset 3D...';
    this.pillSubtitleEl.textContent = this.resolutionText
      ? `${this.activeCameraLabel} • ${this.resolutionText}`
      : this.activeCameraLabel;
  }

  private setRingProgress(progress: number, color: string): void {
    const clamped = Math.max(0, Math.min(1, progress));
    const offset = RING_CIRCUMFERENCE * (1 - clamped);
    this.ringProgressEl.style.strokeDashoffset = offset.toFixed(2);
    this.ringProgressEl.style.stroke = color;
  }

  private populateCameraSelect(devices: CameraDeviceInfo[], activeDeviceId: string | null): void {
    if (devices.length === 0) return;
    this.cameraSelectEl.replaceChildren();
    for (const d of devices) {
      const option = document.createElement('option');
      const tag = d.isPreferredIntegrated ? ' (Disarankan)' : d.score < 0 ? ' (IR/Virtual)' : '';
      option.value = d.deviceId;
      option.textContent = `${d.label}${tag}`;
      option.selected = d.deviceId === activeDeviceId;
      this.cameraSelectEl.appendChild(option);
    }
  }

  private toggleGuide(): void {
    this.guideOpen = !this.guideOpen;
    this.guidePanelEl.classList.toggle('hidden', !this.guideOpen);
    this.guideBtnEl.classList.toggle('ring-2', this.guideOpen);
    this.guideBtnEl.classList.toggle('ring-white/40', this.guideOpen);
  }

  private updatePreviewButtonStates(): void {
    const previewButtons = this.root.querySelectorAll<HTMLButtonElement>('[data-preview-gesture]');
    previewButtons.forEach((btn) => {
      const active = btn.dataset.previewGesture === this.activePreviewGesture;
      btn.classList.toggle('bg-white/20', active);
      btn.classList.toggle('border-white/35', active);
    });
  }

  dispose(): void {
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers.length = 0;
  }

  private cameraIconSvg(enabled: boolean): string {
    if (enabled) {
      return `<svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
        <path stroke-linecap="round" stroke-linejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
      </svg>`;
    }
    return `<svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
      <path stroke-linecap="round" stroke-linejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
    </svg>`;
  }

  private audioIconSvg(muted: boolean): string {
    if (!muted) {
      return `<svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
        <path stroke-linecap="round" stroke-linejoin="round" d="M11 5L6 9H2v6h4l5 4V5zM15.54 8.46a5 5 0 010 7.07M19.07 4.93a10 10 0 010 14.14" />
      </svg>`;
    }
    return `<svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
      <path stroke-linecap="round" stroke-linejoin="round" d="M11 5L6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6" />
    </svg>`;
  }

  private guideIconSvg(): string {
    return `<svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
      <path stroke-linecap="round" stroke-linejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 00-2.456 2.456z" />
    </svg>`;
  }
}
