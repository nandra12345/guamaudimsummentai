import { CAMERA_CONFIG } from '../config/constants';
import type { CameraDeviceInfo, EventBus } from './EventBus';

export function scoreCameraDeviceLabel(label: string): number {
  const normalized = label.trim();
  if (!normalized) return 0;

  for (const excluded of CAMERA_CONFIG.EXCLUDED_LABEL_PATTERNS) {
    if (excluded.test(normalized)) {
      return -1000;
    }
  }

  let score = 20;
  for (let i = 0; i < CAMERA_CONFIG.PREFERRED_LABEL_PATTERNS.length; i++) {
    const pattern = CAMERA_CONFIG.PREFERRED_LABEL_PATTERNS[i];
    if (pattern?.test(normalized)) {
      score += 200 - i * 20;
      break;
    }
  }

  return score;
}

export class CameraManager {
  private stream: MediaStream | null = null;
  private enabled = false;
  private mirrored: boolean = CAMERA_CONFIG.MIRRORED;
  private activeDeviceId: string | null = null;
  private activeDeviceLabel = '';
  private availableDevices: CameraDeviceInfo[] = [];

  private readonly handleDeviceChange = (): void => {
    void this.refreshDeviceList();
  };

  constructor(
    private readonly videoElement: HTMLVideoElement,
    private readonly eventBus: EventBus
  ) {
    this.applyMirrorStyle();
    if (typeof navigator !== 'undefined' && navigator.mediaDevices) {
      navigator.mediaDevices.addEventListener('devicechange', this.handleDeviceChange);
    }
  }

  async start(preferredDeviceId?: string): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      const message = 'Browser tidak mendukung akses kamera WebRTC (navigator.mediaDevices).';
      this.eventBus.emit('camera:error', { message });
      throw new Error(message);
    }

    this.stopTracksOnly();

    try {
      const initialConstraints = this.buildConstraints(preferredDeviceId);
      let stream = await navigator.mediaDevices.getUserMedia(initialConstraints);

      // Enumerate devices now that permission has been granted and labels are visible
      const devices = await this.refreshDeviceList();
      const currentTrack = stream.getVideoTracks()[0];
      const currentSettings = currentTrack?.getSettings();
      const currentDeviceId = currentSettings?.deviceId ?? null;
      const currentLabel = currentTrack?.label ?? '';

      // On Lenovo Yoga 7i 2-in-1, Windows exposes "Integrated Camera", "Integrated IR Camera",
      // and "Smart Connect Camera". Automatically switch to physical RGB Integrated Camera if needed.
      if (!preferredDeviceId && devices.length > 0) {
        const best = devices[0];
        const currentScore = scoreCameraDeviceLabel(currentLabel);
        if (best && best.deviceId !== currentDeviceId && best.score > currentScore) {
          stream.getTracks().forEach((track) => track.stop());
          stream = await navigator.mediaDevices.getUserMedia(this.buildConstraints(best.deviceId));
        }
      }

      this.stream = stream;
      const activeTrack = stream.getVideoTracks()[0];
      const activeSettings = activeTrack?.getSettings();
      this.activeDeviceId = activeSettings?.deviceId ?? null;
      this.activeDeviceLabel = activeTrack?.label || 'Integrated Camera';

      this.videoElement.srcObject = stream;
      this.videoElement.playsInline = true;
      this.videoElement.muted = true;
      this.applyMirrorStyle();

      await this.waitForVideoMetadata();
      await this.videoElement.play();

      this.enabled = true;
      this.videoElement.style.opacity = '1';

      await this.refreshDeviceList();
      this.eventBus.emit('camera:toggled', { enabled: true });
      this.eventBus.emit('camera:ready', {
        videoWidth: this.videoElement.videoWidth,
        videoHeight: this.videoElement.videoHeight,
        deviceId: this.activeDeviceId ?? '',
        deviceLabel: this.activeDeviceLabel,
        mirrored: this.mirrored,
      });
    } catch (error) {
      this.enabled = false;
      const message =
        error instanceof Error
          ? `Gagal mengakses Integrated Camera: ${error.message}`
          : 'Gagal mengakses kamera laptop.';
      this.eventBus.emit('camera:error', { message });
      throw error;
    }
  }

  stop(): void {
    this.stopTracksOnly();
    this.videoElement.srcObject = null;
    this.videoElement.style.opacity = '0';
    this.enabled = false;
    this.eventBus.emit('camera:toggled', { enabled: false });
  }

  async toggle(): Promise<boolean> {
    if (this.enabled) {
      this.stop();
      return false;
    }
    await this.start(this.activeDeviceId ?? undefined);
    return true;
  }

  async switchCamera(deviceId: string): Promise<void> {
    await this.start(deviceId);
  }

  setMirrored(mirrored: boolean): void {
    this.mirrored = mirrored;
    this.applyMirrorStyle();
  }

  isMirrored(): boolean {
    return this.mirrored;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getVideoElement(): HTMLVideoElement {
    return this.videoElement;
  }

  getActiveDeviceId(): string | null {
    return this.activeDeviceId;
  }

  getActiveDeviceLabel(): string {
    return this.activeDeviceLabel;
  }

  getAvailableDevices(): CameraDeviceInfo[] {
    return [...this.availableDevices];
  }

  dispose(): void {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices) {
      navigator.mediaDevices.removeEventListener('devicechange', this.handleDeviceChange);
    }
    this.stop();
  }

  private buildConstraints(deviceId?: string): MediaStreamConstraints {
    const video: MediaTrackConstraints = {
      width: { ideal: CAMERA_CONFIG.IDEAL_WIDTH },
      height: { ideal: CAMERA_CONFIG.IDEAL_HEIGHT },
      frameRate: { ideal: CAMERA_CONFIG.IDEAL_FPS, max: CAMERA_CONFIG.MAX_FPS },
    };

    if (deviceId) {
      video.deviceId = { exact: deviceId };
    } else {
      video.facingMode = { ideal: 'user' };
    }

    return {
      audio: false,
      video,
    };
  }

  private async refreshDeviceList(): Promise<CameraDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const allDevices = await navigator.mediaDevices.enumerateDevices();
    const videoInputs = allDevices
      .filter((d) => d.kind === 'videoinput')
      .map((d) => {
        const score = scoreCameraDeviceLabel(d.label);
        return {
          deviceId: d.deviceId,
          label: d.label || 'Kamera Tidak Dikenal',
          score,
          isPreferredIntegrated: score >= 100,
        };
      })
      .sort((a, b) => b.score - a.score);

    this.availableDevices = videoInputs;
    this.eventBus.emit('camera:devices', {
      devices: videoInputs,
      activeDeviceId: this.activeDeviceId,
    });
    return videoInputs;
  }

  private applyMirrorStyle(): void {
    this.videoElement.style.transform = this.mirrored ? 'scaleX(-1)' : 'none';
  }

  private stopTracksOnly(): void {
    if (!this.stream) return;
    for (const track of this.stream.getTracks()) {
      track.stop();
    }
    this.stream = null;
  }

  private waitForVideoMetadata(): Promise<void> {
    if (this.videoElement.readyState >= HTMLMediaElement.HAVE_METADATA) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const onLoaded = (): void => {
        this.videoElement.removeEventListener('loadedmetadata', onLoaded);
        resolve();
      };
      this.videoElement.addEventListener('loadedmetadata', onLoaded, { once: true });
    });
  }
}
