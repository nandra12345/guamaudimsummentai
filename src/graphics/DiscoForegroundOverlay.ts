interface DiscoSpot {
  bandY: number;
  arcAmp: number;
  phase: number;
  speed: number;
  radius: number;
  spriteIdx: number;
  twinklePhase: number;
}

interface TopSpotLight {
  xFrac: number;
  yFrac: number;
  baseAngle: number;
  sweepAmp: number;
  sweepFreq: number;
  phase: number;
  rgb: string;
}

const SPRITE_COLORS = [
  '192, 48, 255',  // Neon Purple
  '255, 64, 214',  // Hot Magenta
  '48, 238, 255',  // Cyber Cyan
  '255, 224, 102', // Club Gold
  '255, 255, 255', // Diamond White
] as const;

const TOP_LIGHTS: TopSpotLight[] = [
  { xFrac: 0.11, yFrac: 0.018, baseAngle: 0.35, sweepAmp: 0.42, sweepFreq: 1.45, phase: 0.0, rgb: '192, 48, 255' },
  { xFrac: 0.31, yFrac: 0.015, baseAngle: 0.16, sweepAmp: 0.38, sweepFreq: 1.68, phase: 1.3, rgb: '48, 238, 255' },
  { xFrac: 0.69, yFrac: 0.015, baseAngle: -0.16, sweepAmp: 0.38, sweepFreq: 1.62, phase: 2.5, rgb: '255, 64, 214' },
  { xFrac: 0.89, yFrac: 0.018, baseAngle: -0.35, sweepAmp: 0.42, sweepFreq: 1.5, phase: 3.9, rgb: '255, 214, 88' },
];

export class DiscoForegroundOverlay {
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly sprites: HTMLCanvasElement[] = [];
  private readonly spots: DiscoSpot[] = [];

  private simTime = 0;
  private fade = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = this.canvas.getContext('2d');
    this.buildGlowSprites();
    this.initMirrorBallSpots(42);
  }

  update(dtMs: number, active: boolean): void {
    const dtSec = Math.min(Math.max(dtMs, 0), 100) / 1000;
    this.simTime += dtSec;

    if (active) {
      this.fade = Math.min(1, this.fade + dtSec / 0.32);
    } else {
      this.fade = Math.max(0, this.fade - dtSec / 0.35);
    }

    if (this.fade <= 0.002) {
      this.canvas.style.opacity = '0';
      if (this.ctx) {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
      return;
    }

    this.canvas.style.opacity = this.fade.toFixed(3);
    this.renderFrame();
  }

  dispose(): void {
    this.canvas.style.opacity = '0';
    if (this.ctx) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
    this.sprites.length = 0;
    this.spots.length = 0;
  }

  private renderFrame(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const fallbackW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const fallbackH = typeof window !== 'undefined' ? window.innerHeight : 720;
    const dw = this.canvas.clientWidth || fallbackW;
    const dh = this.canvas.clientHeight || fallbackH;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
    const w = Math.max(1, Math.floor(dw * dpr));
    const h = Math.max(1, Math.floor(dh * dpr));

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    ctx.save();
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'screen';

    // 128 BPM beat pulse matching NeonLaserEffect
    const beatPeriod = 0.468;
    const beatPhase = (this.simTime % beatPeriod) / beatPeriod;
    const beatIndex = Math.floor(this.simTime / beatPeriod);
    const discoBeat = Math.exp(-beatPhase * 5.0);

    // 1. Moving-head top club spotlight cones sweeping IN FRONT of user
    for (let i = 0; i < TOP_LIGHTS.length; i++) {
      const light = TOP_LIGHTS[i]!;
      const ox = light.xFrac * w;
      const oy = light.yFrac * h;
      const angle =
        light.baseAngle + Math.sin(this.simTime * light.sweepFreq + light.phase) * light.sweepAmp;
      const coneLen = h * 0.96;
      const halfSpread = w * 0.14;

      const altActive = (beatIndex + i) % 2 === 0 ? 1.0 : 0.58;
      const beamAlpha = (0.11 + discoBeat * 0.13) * altActive;

      ctx.save();
      ctx.translate(ox, oy);
      ctx.rotate(angle);

      const grad = ctx.createLinearGradient(0, 0, 0, coneLen);
      grad.addColorStop(0, `rgba(${light.rgb}, ${(beamAlpha * 1.8).toFixed(3)})`);
      grad.addColorStop(0.35, `rgba(${light.rgb}, ${beamAlpha.toFixed(3)})`);
      grad.addColorStop(1, `rgba(${light.rgb}, 0)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-w * 0.012, 0);
      ctx.lineTo(w * 0.012, 0);
      ctx.lineTo(halfSpread, coneLen);
      ctx.lineTo(-halfSpread, coneLen);
      ctx.closePath();
      ctx.fill();

      // Compact lens orb flare along top ceiling bar
      const orbRadius = w * 0.022 * (1 + discoBeat * 0.25);
      const orbGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, orbRadius);
      orbGrad.addColorStop(0, `rgba(255, 255, 255, ${(0.75 + discoBeat * 0.25).toFixed(2)})`);
      orbGrad.addColorStop(0.35, `rgba(${light.rgb}, 0.65)`);
      orbGrad.addColorStop(1, `rgba(${light.rgb}, 0)`);
      ctx.fillStyle = orbGrad;
      ctx.beginPath();
      ctx.arc(0, 0, orbRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    // 2. Spinning mirror-ball caustic light spots sweeping across front of user & frame
    for (const spot of this.spots) {
      const theta = ((this.simTime * spot.speed + spot.phase) % (Math.PI * 2));
      // Only render front hemisphere of spinning mirror ball (sin > -0.1)
      const depthSin = Math.sin(theta);
      if (depthSin < 0) continue;

      const xNorm = 0.5 + Math.cos(theta) * 0.52;
      const yNorm = spot.bandY + depthSin * spot.arcAmp;
      if (yNorm < -0.05 || yNorm > 1.05) continue;

      const twinkle = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(this.simTime * 6.5 + spot.twinklePhase), 2.0);
      const spotAlpha = depthSin * (0.28 + discoBeat * 0.28) * twinkle;
      if (spotAlpha < 0.02) continue;

      const sprite = this.sprites[spot.spriteIdx];
      if (!sprite) continue;

      const size = spot.radius * Math.min(w, h) * (0.75 + depthSin * 0.45);
      ctx.globalAlpha = Math.min(0.75, spotAlpha);
      ctx.drawImage(sprite, xNorm * w - size * 0.5, yNorm * h - size * 0.38, size, size * 0.76);
    }

    ctx.restore();
  }

  private buildGlowSprites(): void {
    if (typeof document === 'undefined') return;
    const size = 64;
    for (const rgb of SPRITE_COLORS) {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const sctx = c.getContext('2d');
      if (sctx) {
        const half = size / 2;
        const g = sctx.createRadialGradient(half, half, 0, half, half, half);
        g.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
        g.addColorStop(0.28, `rgba(${rgb}, 0.78)`);
        g.addColorStop(0.65, `rgba(${rgb}, 0.22)`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        sctx.fillStyle = g;
        sctx.fillRect(0, 0, size, size);
      }
      this.sprites.push(c);
    }
  }

  private initMirrorBallSpots(count: number): void {
    for (let i = 0; i < count; i++) {
      this.spots.push({
        bandY: 0.08 + (i / count) * 0.84,
        arcAmp: 0.04 + (i % 5) * 0.022,
        phase: (i * 1.6180339) % (Math.PI * 2),
        speed: 0.75 + (i % 4) * 0.14,
        radius: 0.022 + (i % 6) * 0.008,
        spriteIdx: i % SPRITE_COLORS.length,
        twinklePhase: i * 2.37,
      });
    }
  }
}
