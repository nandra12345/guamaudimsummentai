import './style.css';
import { SoundSynthesizer } from './audio/SoundSynthesizer';
import type { GestureType, NormalizedPoint } from './config/constants';
import { CameraManager } from './core/CameraManager';
import { EventBus } from './core/EventBus';
import { StateMachine } from './core/StateMachine';
import { AssetLoader } from './graphics/AssetLoader';
import { DimmingOverlay } from './graphics/DimmingOverlay';
import { DiscoForegroundOverlay } from './graphics/DiscoForegroundOverlay';
import { SceneManager } from './graphics/SceneManager';
import { LoveSpamEffect } from './graphics/effects/LoveSpamEffect';
import { NeonLaserEffect } from './graphics/effects/NeonLaserEffect';
import { ThunderstormEffect } from './graphics/effects/ThunderstormEffect';
import { HudController } from './ui/HudController';
import { HandTracker } from './vision/HandTracker';
import { PersonSegmenter } from './vision/PersonSegmenter';

function requireElement<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) {
    throw new Error(`Required DOM element not found: ${selector}`);
  }
  return el;
}

async function bootstrap(): Promise<void> {
  const videoEl = requireElement<HTMLVideoElement>('#camera-feed');
  const dimmingEl = requireElement<HTMLElement>('#dimming-overlay');
  const canvasEl = requireElement<HTMLCanvasElement>('#fx-canvas');
  const fgCanvasEl = requireElement<HTMLCanvasElement>('#person-foreground');
  const discoCanvasEl = requireElement<HTMLCanvasElement>('#disco-foreground');
  const hudRootEl = requireElement<HTMLElement>('#hud-root');

  const eventBus = new EventBus();
  const stateMachine = new StateMachine(eventBus);
  const cameraManager = new CameraManager(videoEl, eventBus);
  const dimmingOverlay = new DimmingOverlay(videoEl, dimmingEl, eventBus);
  const discoForeground = new DiscoForegroundOverlay(discoCanvasEl);
  const sceneManager = new SceneManager(canvasEl, eventBus);
  const assetLoader = new AssetLoader('/draco/');
  const soundSynthesizer = new SoundSynthesizer(eventBus);
  const handTracker = new HandTracker(eventBus);
  const personSegmenter = new PersonSegmenter(fgCanvasEl);

  const thunderstormEffect = new ThunderstormEffect({
    onFlashChange: (intensity) => dimmingOverlay.setLightningFlash(intensity),
    onThunderStrike: () => soundSynthesizer.playThunder(),
  });
  const loveSpamEffect = new LoveSpamEffect(assetLoader, {
    onHeartSpawn: () => soundSynthesizer.playPop(),
  });
  const neonLaserEffect = new NeonLaserEffect({
    onDiscoPulse: (intensity, rgb) => dimmingOverlay.setDiscoPulse(intensity, rgb),
  });

  let previewGesture: GestureType | null = null;

  eventBus.on('effect:stop', ({ gesture }) => {
    if (gesture === 'LOVE' && previewGesture === 'LOVE') {
      previewGesture = null;
    }
  });

  const hud = new HudController(hudRootEl, eventBus, {
    onToggleCamera: async () => {
      if (cameraManager.isEnabled()) {
        cameraManager.stop();
        personSegmenter.setForegroundVisible(false);
        stateMachine.reset();
      } else {
        await cameraManager.start(cameraManager.getActiveDeviceId() ?? undefined);
      }
    },
    onSelectCamera: async (deviceId: string) => {
      await cameraManager.switchCamera(deviceId);
    },
    onToggleAudio: () => {
      soundSynthesizer.toggleMute();
    },
    onUnlockAudio: () => {
      soundSynthesizer.unlock();
    },
    onPreviewGesture: (gesture: GestureType | null) => {
      previewGesture = gesture;
      eventBus.emit('ui:preview-gesture', { gesture });
    },
  });

  // Keyboard shortcuts for quick testing (1: Storm, 2: Love, 3: Neon Laser, 0/Esc: Clear)
  const onKeyDown = (event: KeyboardEvent): void => {
    soundSynthesizer.unlock();
    if (event.key === '1') previewGesture = previewGesture === 'THUNDERSTORM' ? null : 'THUNDERSTORM';
    else if (event.key === '2') previewGesture = previewGesture === 'LOVE' ? null : 'LOVE';
    else if (event.key === '3') previewGesture = previewGesture === 'NEON_LASER' ? null : 'NEON_LASER';
    else if (event.key === '0' || event.key === 'Escape') previewGesture = null;
  };
  window.addEventListener('keydown', onKeyDown);

  let lastTime = performance.now();
  let rafId = 0;

  const tick = (now: number): void => {
    const dtMs = now - lastTime;
    lastTime = now;

    let detectedGesture: GestureType | null = previewGesture;
    let anchor: NormalizedPoint | undefined = previewGesture ? { x: 0.5, y: 0.52 } : undefined;

    if (detectedGesture === null && cameraManager.isEnabled() && handTracker.isReady()) {
      const frame = handTracker.processVideoFrame(videoEl, cameraManager.isMirrored(), now);
      detectedGesture = frame.classification.gesture;
      anchor = frame.classification.anchor;
    }

    stateMachine.update(dtMs, detectedGesture, anchor);

    const currentGesture = stateMachine.getActiveGesture() ?? stateMachine.getCandidateGesture();
    const isLaserLive =
      neonLaserEffect.isActive() ||
      (currentGesture === 'NEON_LASER' && stateMachine.getState() !== 'IDLE');
    const isStormLive =
      thunderstormEffect.isActive() ||
      (currentGesture === 'THUNDERSTORM' && stateMachine.getState() !== 'IDLE');

    const canSegment = cameraManager.isEnabled() && personSegmenter.isReady();
    if (canSegment && (isLaserLive || isStormLive)) {
      const bounds = personSegmenter.processFrame(
        videoEl,
        cameraManager.isMirrored(),
        isLaserLive,
        now
      );
      sceneManager.setPersonBounds(bounds);
    }
    personSegmenter.setForegroundVisible(canSegment && isLaserLive);

    const isDiscoFrontActive =
      stateMachine.getActiveGesture() === 'NEON_LASER' && stateMachine.getState() === 'ACTIVE';
    discoForeground.update(dtMs, isDiscoFrontActive);

    dimmingOverlay.update(dtMs);
    sceneManager.update(dtMs);

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);

  // Start Lenovo Yoga 7i Integrated Camera + Pre-warm Draco Love GLB + MediaPipe HandLandmarker & SelfieSegmenter
  const cameraTask = cameraManager.start().catch(() => {
    // Surfaced cleanly via EventBus -> HudController banner
  });

  const assetsAndVisionTask = (async () => {
    try {
      await sceneManager.registerEffect(thunderstormEffect);
      await sceneManager.registerEffect(neonLaserEffect);
      await Promise.all([
        handTracker.init(),
        personSegmenter.init(),
        assetLoader.prewarmAll().then(() => sceneManager.registerEffect(loveSpamEffect)),
      ]);
      eventBus.emit('vision:ready', { ready: true });
    } catch (error) {
      const msg =
        error instanceof Error
          ? `Gagal memuat engine AI/3D: ${error.message}`
          : 'Gagal memuat model deteksi tangan atau aset 3D.';
      eventBus.emit('vision:error', { message: msg });
    }
  })();

  await Promise.all([cameraTask, assetsAndVisionTask]);

  window.addEventListener(
    'beforeunload',
    () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      hud.dispose();
      discoForeground.dispose();
      personSegmenter.dispose();
      handTracker.dispose();
      soundSynthesizer.dispose();
      sceneManager.dispose();
      assetLoader.dispose();
      dimmingOverlay.dispose();
      cameraManager.dispose();
      eventBus.clear();
    },
    { once: true }
  );
}

void bootstrap();
