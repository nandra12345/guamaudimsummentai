import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { PersonBounds } from '../graphics/effects/IEffect';

const DEFAULT_PERSON_BOUNDS: PersonBounds = {
  detected: false,
  centerX: 0.5,
  headTopY: 0.22,
  shoulderWidth: 0.42,
};

export class PersonSegmenter {
  private segmenter: ImageSegmenter | null = null;
  private initializing: Promise<void> | null = null;

  private readonly maskCanvas: HTMLCanvasElement;
  private readonly maskCtx: CanvasRenderingContext2D;
  private readonly fgCtx: CanvasRenderingContext2D | null;
  private maskImageData: ImageData | null = null;

  private lastVideoTime = -1;
  private lastTimestampMs = 0;
  private smoothedBounds: PersonBounds = { ...DEFAULT_PERSON_BOUNDS };

  constructor(private readonly foregroundCanvas: HTMLCanvasElement) {
    this.maskCanvas = document.createElement('canvas');
    this.maskCtx = this.maskCanvas.getContext('2d')!;
    this.fgCtx = this.foregroundCanvas.getContext('2d');
  }

  async init(): Promise<void> {
    if (this.segmenter) return;
    if (this.initializing) return this.initializing;

    this.initializing = (async () => {
      const vision = await FilesetResolver.forVisionTasks('/wasm');
      // CPU delegate keeps Float32 confidence mask directly in JS memory with zero GPU->CPU readback stall
      this.segmenter = await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/models/selfie_segmenter.tflite',
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    })();

    try {
      await this.initializing;
    } finally {
      this.initializing = null;
    }
  }

  isReady(): boolean {
    return this.segmenter !== null;
  }

  getBounds(): PersonBounds {
    return this.smoothedBounds;
  }

  setForegroundVisible(visible: boolean): void {
    this.foregroundCanvas.style.opacity = visible ? '1' : '0';
    if (!visible && this.fgCtx) {
      this.fgCtx.clearRect(0, 0, this.foregroundCanvas.width, this.foregroundCanvas.height);
    }
  }

  /**
   * Segments the live video frame, updates smoothed head/shoulder bounds, and optionally
   * draws the foreground person cutout onto #person-foreground (behind-user Laser compositing).
   */
  processFrame(
    video: HTMLVideoElement,
    mirrored: boolean,
    renderForegroundCutout: boolean,
    nowMs = performance.now()
  ): PersonBounds {
    if (
      !this.segmenter ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      return this.smoothedBounds;
    }

    if (video.currentTime === this.lastVideoTime) {
      return this.smoothedBounds;
    }
    this.lastVideoTime = video.currentTime;

    const timestampMs = Math.max(this.lastTimestampMs + 1, Math.round(nowMs));
    this.lastTimestampMs = timestampMs;

    const result = this.segmenter.segmentForVideo(video, timestampMs);
    const mask = result.confidenceMasks?.[0];
    if (!mask) {
      result.close();
      return this.smoothedBounds;
    }

    try {
      const mw = mask.width;
      const mh = mask.height;
      const floats = mask.getAsFloat32Array();

      this.updateMaskAndBounds(floats, mw, mh, video, mirrored, renderForegroundCutout);

      if (renderForegroundCutout) {
        this.drawForegroundCutout(video, mirrored);
      }
    } finally {
      result.close();
    }

    return this.smoothedBounds;
  }

  dispose(): void {
    this.segmenter?.close();
    this.segmenter = null;
    this.lastVideoTime = -1;
  }

  private updateMaskAndBounds(
    floats: Float32Array,
    mw: number,
    mh: number,
    video: HTMLVideoElement,
    mirrored: boolean,
    buildAlphaMask: boolean
  ): void {
    if (buildAlphaMask) {
      if (this.maskCanvas.width !== mw || this.maskCanvas.height !== mh || !this.maskImageData) {
        this.maskCanvas.width = mw;
        this.maskCanvas.height = mh;
        this.maskImageData = this.maskCtx.createImageData(mw, mh);
      }
      const data = this.maskImageData.data;
      const len = mw * mh;
      for (let i = 0; i < len; i++) {
        const conf = floats[i] ?? 0;
        // Soft smoothstep edge around 0.42..0.72 avoids harsh pixelated halo around hair/shoulders
        const t = Math.max(0, Math.min(1, (conf - 0.42) / 0.30));
        const alpha = Math.round(t * t * (3 - 2 * t) * 255);
        const p = i * 4;
        data[p] = 255;
        data[p + 1] = 255;
        data[p + 2] = 255;
        data[p + 3] = alpha;
      }
      this.maskCtx.putImageData(this.maskImageData, 0, 0);
    }

    // Scan mask to extract head top & shoulder width in raw video normalized space
    let topRow = mh;
    let sumX = 0;
    let headSamples = 0;

    // 1. Find top of head & upper-body center X
    for (let y = 0; y < mh; y += 2) {
      let rowHits = 0;
      let rowSumX = 0;
      const rowOffset = y * mw;
      for (let x = 0; x < mw; x += 2) {
        if ((floats[rowOffset + x] ?? 0) >= 0.55) {
          rowHits++;
          rowSumX += x / mw;
        }
      }
      if (rowHits >= 4) {
        if (y < topRow) topRow = y;
        if (y < mh * 0.65) {
          sumX += rowSumX;
          headSamples += rowHits;
        }
      }
    }

    if (headSamples < 12 || topRow >= mh) {
      return;
    }

    const rawCenterX = sumX / headSamples;
    const rawHeadTopY = topRow / mh;

    // 2. Measure shoulder width in the band roughly [headTop + 0.16 .. headTop + 0.48]
    const shoulderYStart = Math.min(mh - 1, Math.floor((rawHeadTopY + 0.16) * mh));
    const shoulderYEnd = Math.min(mh - 1, Math.floor((rawHeadTopY + 0.48) * mh));
    let minShoulderX = 1;
    let maxShoulderX = 0;
    let shoulderHits = 0;

    for (let y = shoulderYStart; y <= shoulderYEnd; y += 2) {
      let leftX = -1;
      let rightX = -1;
      const rowOffset = y * mw;
      for (let x = 0; x < mw; x += 2) {
        if ((floats[rowOffset + x] ?? 0) >= 0.55) {
          if (leftX < 0) leftX = x / mw;
          rightX = x / mw;
        }
      }
      if (leftX >= 0 && rightX - leftX > 0.08) {
        minShoulderX = Math.min(minShoulderX, leftX);
        maxShoulderX = Math.max(maxShoulderX, rightX);
        shoulderHits++;
      }
    }

    const rawShoulderWidth =
      shoulderHits > 0 ? Math.max(0.22, Math.min(0.85, maxShoulderX - minShoulderX)) : 0.42;

    // Project raw normalized video coordinates into viewport object-fit: cover normalized coords
    const vw = this.foregroundCanvas.clientWidth || window.innerWidth;
    const vh = this.foregroundCanvas.clientHeight || window.innerHeight;
    const cover = computeCoverTransform(video.videoWidth, video.videoHeight, vw, vh);

    const mappedXRaw = ((rawCenterX * video.videoWidth - cover.sx) / cover.sw);
    const screenCenterX = Math.max(0.12, Math.min(0.88, mirrored ? 1 - mappedXRaw : mappedXRaw));
    const screenHeadTopY = Math.max(
      0.04,
      Math.min(0.75, (rawHeadTopY * video.videoHeight - cover.sy) / cover.sh)
    );
    const screenShoulderWidth = Math.max(
      0.2,
      Math.min(0.82, (rawShoulderWidth * video.videoWidth) / cover.sw)
    );

    // Smooth with gentle EMA so clouds & rain never jitter
    const ema = 0.22;
    this.smoothedBounds = {
      detected: true,
      centerX: this.smoothedBounds.centerX + (screenCenterX - this.smoothedBounds.centerX) * ema,
      headTopY: this.smoothedBounds.headTopY + (screenHeadTopY - this.smoothedBounds.headTopY) * ema,
      shoulderWidth:
        this.smoothedBounds.shoulderWidth + (screenShoulderWidth - this.smoothedBounds.shoulderWidth) * ema,
    };
  }

  private drawForegroundCutout(video: HTMLVideoElement, mirrored: boolean): void {
    const ctx = this.fgCtx;
    if (!ctx) return;

    const dw = this.foregroundCanvas.clientWidth || window.innerWidth;
    const dh = this.foregroundCanvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const targetW = Math.max(1, Math.floor(dw * dpr));
    const targetH = Math.max(1, Math.floor(dh * dpr));

    if (this.foregroundCanvas.width !== targetW || this.foregroundCanvas.height !== targetH) {
      this.foregroundCanvas.width = targetW;
      this.foregroundCanvas.height = targetH;
    }

    const cover = computeCoverTransform(video.videoWidth, video.videoHeight, targetW, targetH);

    ctx.save();
    ctx.clearRect(0, 0, targetW, targetH);

    if (mirrored) {
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
    }

    // Dim user silhouette slightly during Party so they blend naturally into the dark disco club
    ctx.filter = 'brightness(0.50) contrast(1.08)';
    ctx.drawImage(video, cover.sx, cover.sy, cover.sw, cover.sh, 0, 0, targetW, targetH);

    // Feathered mask cutout
    ctx.globalCompositeOperation = 'destination-in';
    ctx.filter = 'blur(2px)';
    ctx.drawImage(
      this.maskCanvas,
      (cover.sx / video.videoWidth) * this.maskCanvas.width,
      (cover.sy / video.videoHeight) * this.maskCanvas.height,
      (cover.sw / video.videoWidth) * this.maskCanvas.width,
      (cover.sh / video.videoHeight) * this.maskCanvas.height,
      0,
      0,
      targetW,
      targetH
    );

    ctx.restore();
  }
}

function computeCoverTransform(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): { sx: number; sy: number; sw: number; sh: number } {
  const srcAspect = srcW / Math.max(1, srcH);
  const dstAspect = dstW / Math.max(1, dstH);

  if (srcAspect > dstAspect) {
    const sw = srcH * dstAspect;
    return {
      sx: (srcW - sw) * 0.5,
      sy: 0,
      sw,
      sh: srcH,
    };
  }
  const sh = srcW / Math.max(0.01, dstAspect);
  return {
    sx: 0,
    sy: (srcH - sh) * 0.5,
    sw: srcW,
    sh,
  };
}
