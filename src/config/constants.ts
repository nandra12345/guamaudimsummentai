export type AppState = 'IDLE' | 'CHARGING' | 'ACTIVE' | 'COOLDOWN';

export type GestureType = 'THUNDERSTORM' | 'LOVE' | 'NEON_LASER';

export interface NormalizedPoint {
  x: number;
  y: number;
  z?: number;
}

export const TIMING = {
  /** Must hold gesture consistently for 350ms before triggering ACTIVE. */
  CHARGE_DURATION_MS: 350,
  /** Brief tracking drop tolerance (1-2 frames) without killing active effect. */
  GRACE_PERIOD_MS: 200,
  /** Brief cooldown after effect ends to avoid accidental re-trigger bounce. */
  COOLDOWN_DURATION_MS: 450,
  /** Love effect stays visible for at most 3 seconds until user forms Love again. */
  LOVE_MAX_DURATION_MS: 3000,
  /** Minimum time user must release blocked gesture before re-forming it. */
  RETRIGGER_RESET_MS: 180,
  /** Smooth brightness/vignette transition duration. */
  DIMMING_TRANSITION_MS: 300,
} as const;

export const DIMMING = {
  IDLE_BRIGHTNESS: 1.0,
  ACTIVE_BRIGHTNESS: 0.82,
  /** Per-gesture cinematic brightness: Neon Laser darkens 62% (50-70% range) so neon beams pop. */
  GESTURE_BRIGHTNESS: {
    THUNDERSTORM: 0.78,
    LOVE: 0.82,
    NEON_LASER: 0.38,
  } as Record<GestureType, number>,
  GESTURE_VIGNETTE_EDGE: {
    THUNDERSTORM: 'rgba(5, 8, 15, 0.32)',
    LOVE: 'rgba(5, 8, 15, 0.25)',
    NEON_LASER: 'rgba(2, 4, 10, 0.65)',
  } as Record<GestureType, string>,
  VIGNETTE_IDLE_OPACITY: 0.0,
  VIGNETTE_ACTIVE_OPACITY: 1.0,
  VIGNETTE_EDGE_COLOR: 'rgba(5, 8, 15, 0.25)',
  VIGNETTE_MID_COLOR: 'rgba(5, 8, 15, 0.08)',
} as const;

export const CAMERA_CONFIG = {
  IDEAL_WIDTH: 1280,
  IDEAL_HEIGHT: 720,
  IDEAL_FPS: 30,
  MAX_FPS: 60,
  MIRRORED: true,
  PREFERRED_LABEL_PATTERNS: [
    /\bintegrated\s*camera\b/i,
    /\bintegrated\s*webcam\b/i,
    /\blenovo\b.*\bcamera\b/i,
    /\bhd\s*camera\b/i,
    /\bfhd\s*camera\b/i,
    /\bqhd\s*camera\b/i,
  ],
  EXCLUDED_LABEL_PATTERNS: [
    /\bir\b/i,
    /infrared/i,
    /windows\s*hello/i,
    /smart\s*connect/i,
    /virtual/i,
    /\bobs\b/i,
    /droidcam/i,
    /manycam/i,
    /\bndi\b/i,
    /snap\s*camera/i,
    /phone\s*link/i,
  ],
} as const;

export const VISION_THRESHOLDS = {
  NUM_HANDS: 2,
  MIN_DETECTION_CONFIDENCE: 0.55,
  MIN_TRACKING_CONFIDENCE: 0.7,
  MIN_PRESENCE_CONFIDENCE: 0.55,
  /** Empirical calibration against rain.jpg (58-62 deg aspect-corrected). */
  THUMB_DOWN_MAX_ANGLE_NORM_DEG: 60,
  THUMB_DOWN_MAX_ANGLE_ASPECT_DEG: 72,
  /** Scale-invariant palm-normalized thresholds calibrated against love.jpg & reference photo. */
  LOVE_THUMB_PAIR_PALM_RATIO: 0.65,
  LOVE_INDEX_PAIR_PALM_RATIO: 0.75,
  LOVE_CAVITY_PIP_RATIO: 1.45,
  LOVE_WRIST_SPREAD_PALM_RATIO: 1.7,
  /** Thumb + Index Raised (and side-profile / Shaka fallback) for Neon Laser Show. */
  LASER_INDEX_MAX_BEND_DEG: 54,
  LASER_INDEX_MCP_RATIO: 1.22,
  LASER_THUMB_PALM_RATIO: 0.42,
  LASER_PINKY_MAX_BEND_DEG: 42,
  LASER_PINKY_MCP_RATIO: 1.2,
} as const;

export const GRAPHICS_CONFIG = {
  CAMERA_FOV: 50,
  CAMERA_NEAR: 0.1,
  CAMERA_FAR: 100,
  CAMERA_Z: 6,
  BLOOM_THRESHOLD: 0.72,
  BLOOM_STRENGTH: 0.9,
  BLOOM_RADIUS: 0.5,
  MAX_PIXEL_RATIO: 2,
} as const;

export const GESTURE_META: Record<
  GestureType,
  {
    label: string;
    shortLabel: string;
    icon: string;
    accentColor: string;
    effectName: string;
    poseHint: string;
  }
> = {
  THUNDERSTORM: {
    label: 'Badai Petir',
    shortLabel: 'Storm',
    icon: '⛈️',
    accentColor: '#7dd3fc',
    effectName: 'Thunderstorm Rain',
    poseHint: 'Dua jempol menghadap ke bawah & jari mengepal',
  },
  LOVE: {
    label: 'Hati 3D',
    shortLabel: 'Love',
    icon: '💖',
    accentColor: '#fb7185',
    effectName: '3D Love Fountain',
    poseHint: 'Temukan kedua jempol & telunjuk membentuk lubang hati',
  },
  NEON_LASER: {
    label: 'Neon Laser',
    shortLabel: 'Laser',
    icon: '⚡',
    accentColor: '#c026d3',
    effectName: 'Neon Laser Show',
    poseHint: 'Angkat jempol & telunjuk / Rock-On / Shaka (1 atau 2 tangan)',
  },
};
