import { VISION_THRESHOLDS, type GestureType, type NormalizedPoint } from '../config/constants';

export interface HandLandmark {
  x: number;
  y: number;
  z: number;
}

export type HandLandmarks = readonly HandLandmark[];

export interface GestureClassificationResult {
  gesture: GestureType | null;
  confidence: number;
  anchor?: NormalizedPoint;
}

const FINGER_JOINTS = {
  index: { mcp: 5, pip: 6, tip: 8 },
  middle: { mcp: 9, pip: 10, tip: 12 },
  ring: { mcp: 13, pip: 14, tip: 16 },
  pinky: { mcp: 17, pip: 18, tip: 20 },
} as const;

export function distAspect(a: HandLandmark, b: HandLandmark, aspect: number): number {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

export function angleBetweenDeg(ax: number, ay: number, bx: number, by: number): number {
  const normA = Math.hypot(ax, ay);
  const normB = Math.hypot(bx, by);
  if (normA < 1e-6 || normB < 1e-6) return 180;
  const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (normA * normB)));
  return (Math.acos(cos) * 180) / Math.PI;
}

export function getPalmSize(hand: HandLandmarks, aspect: number): number {
  const wrist = hand[0];
  const middleMcp = hand[9];
  if (!wrist || !middleMcp) return 1e-4;
  return Math.max(1e-4, distAspect(wrist, middleMcp, aspect));
}

export function isFingerCurled(
  hand: HandLandmarks,
  tipIdx: number,
  pipIdx: number,
  aspect: number
): boolean {
  const wrist = hand[0];
  const tip = hand[tipIdx];
  const pip = hand[pipIdx];
  if (!wrist || !tip || !pip) return false;
  return distAspect(tip, wrist, aspect) < distAspect(pip, wrist, aspect);
}

export function getJointBendAngleDeg(
  hand: HandLandmarks,
  baseIdx: number,
  midIdx: number,
  tipIdx: number,
  aspect: number
): number {
  const base = hand[baseIdx];
  const mid = hand[midIdx];
  const tip = hand[tipIdx];
  if (!base || !mid || !tip) return 180;
  return angleBetweenDeg(
    (mid.x - base.x) * aspect,
    mid.y - base.y,
    (tip.x - mid.x) * aspect,
    tip.y - mid.y
  );
}

export function getThumbDownAngleDeg(hand: HandLandmarks, aspect: number): number {
  const mcp = hand[2];
  const tip = hand[4];
  if (!mcp || !tip) return 180;
  return angleBetweenDeg((tip.x - mcp.x) * aspect, tip.y - mcp.y, 0, 1);
}

export function isSingleHandThumbDown(hand: HandLandmarks, aspect: number): boolean {
  const mcp = hand[2];
  const ip = hand[3];
  const tip = hand[4];
  const indexMcp = hand[5];
  if (!mcp || !ip || !tip || !indexMcp) return false;

  if (!(tip.y > ip.y && ip.y > mcp.y && tip.y > indexMcp.y)) {
    return false;
  }

  const angleDown = getThumbDownAngleDeg(hand, aspect);
  if (angleDown > VISION_THRESHOLDS.THUMB_DOWN_MAX_ANGLE_ASPECT_DEG) {
    return false;
  }

  const thumbBend = getJointBendAngleDeg(hand, 2, 3, 4, aspect);
  if (thumbBend > 50) {
    return false;
  }

  return (
    isFingerCurled(hand, FINGER_JOINTS.index.tip, FINGER_JOINTS.index.pip, aspect) &&
    isFingerCurled(hand, FINGER_JOINTS.middle.tip, FINGER_JOINTS.middle.pip, aspect) &&
    isFingerCurled(hand, FINGER_JOINTS.ring.tip, FINGER_JOINTS.ring.pip, aspect) &&
    isFingerCurled(hand, FINGER_JOINTS.pinky.tip, FINGER_JOINTS.pinky.pip, aspect)
  );
}

/**
 * Detects the "Thumb & Index Raised" Neon Laser pose (supports both canonical thumb+index up
 * and side-profile / Shaka upward poses seen in reference photos without conflicting with Love or Rain).
 */
export function isSingleHandNeonLaser(hand: HandLandmarks, aspect: number): boolean {
  const wrist = hand[0];
  const thumbMcp = hand[2];
  const thumbTip = hand[4];
  const indexMcp = hand[5];
  const indexPip = hand[6];
  const indexTip = hand[8];
  const pinkyMcp = hand[17];
  const pinkyPip = hand[18];
  const pinkyTip = hand[20];
  if (
    !wrist ||
    !thumbMcp ||
    !thumbTip ||
    !indexMcp ||
    !indexPip ||
    !indexTip ||
    !pinkyMcp ||
    !pinkyPip ||
    !pinkyTip
  ) {
    return false;
  }

  const palm = getPalmSize(hand, aspect);
  const midCurled = isFingerCurled(hand, FINGER_JOINTS.middle.tip, FINGER_JOINTS.middle.pip, aspect);
  const ringCurled = isFingerCurled(hand, FINGER_JOINTS.ring.tip, FINGER_JOINTS.ring.pip, aspect);
  if (!midCurled || !ringCurled) return false;

  const thumbUpOrOpen =
    thumbTip.y < thumbMcp.y + 0.02 ||
    (distAspect(thumbTip, indexMcp, aspect) / palm >= VISION_THRESHOLDS.LASER_THUMB_PALM_RATIO &&
      getThumbDownAngleDeg(hand, aspect) >= 85);

  if (!thumbUpOrOpen) return false;

  // Variant A: Canonical Thumb + Index Finger Raised (L-shape / pointing up)
  const pinkyCurled = isFingerCurled(hand, FINGER_JOINTS.pinky.tip, FINGER_JOINTS.pinky.pip, aspect);
  const indexBend = getJointBendAngleDeg(hand, 5, 6, 8, aspect);
  const indexTipFromMcp = distAspect(indexTip, indexMcp, aspect);
  const indexPipFromMcp = distAspect(indexPip, indexMcp, aspect);
  const indexExtendedUp =
    indexTip.y < indexPip.y &&
    indexTip.y < indexMcp.y &&
    !isFingerCurled(hand, 8, 6, aspect) &&
    indexBend <= VISION_THRESHOLDS.LASER_INDEX_MAX_BEND_DEG &&
    indexTipFromMcp > indexPipFromMcp * VISION_THRESHOLDS.LASER_INDEX_MCP_RATIO;

  if (pinkyCurled && indexExtendedUp) {
    return true;
  }

  // Variant B: Side-profile upward finger / Shaka / iOS Rock-On compatibility
  const indexCurled = isFingerCurled(hand, FINGER_JOINTS.index.tip, FINGER_JOINTS.index.pip, aspect);
  const pinkyBend = getJointBendAngleDeg(hand, 17, 18, 20, aspect);
  const pinkyTipFromMcp = distAspect(pinkyTip, pinkyMcp, aspect);
  const pinkyPipFromMcp = distAspect(pinkyPip, pinkyMcp, aspect);
  const pinkyExtended =
    !pinkyCurled &&
    ((pinkyBend <= VISION_THRESHOLDS.LASER_PINKY_MAX_BEND_DEG &&
      pinkyTipFromMcp > pinkyPipFromMcp * VISION_THRESHOLDS.LASER_PINKY_MCP_RATIO) ||
      distAspect(pinkyTip, wrist, aspect) > distAspect(pinkyPip, wrist, aspect) * 1.15);

  // iOS 17 FaceTime "Rock On" (index + pinky extended, middle + ring curled)
  if (indexExtendedUp && pinkyExtended) {
    return true;
  }

  const thumbAboveOrSpread =
    thumbTip.y <= thumbMcp.y - 0.02 ||
    (distAspect(thumbTip, indexMcp, aspect) / palm >= 0.72 && getThumbDownAngleDeg(hand, aspect) >= 95);

  return indexCurled && pinkyExtended && thumbAboveOrSpread;
}

export function detectTwoHandedLove(
  handA: HandLandmarks,
  handB: HandLandmarks,
  aspect: number
): NormalizedPoint | null {
  const wristA = handA[0];
  const wristB = handB[0];
  const thumbA = handA[4];
  const thumbB = handB[4];
  const pipA = handA[6];
  const pipB = handB[6];
  const indexA = handA[8];
  const indexB = handB[8];
  if (!wristA || !wristB || !thumbA || !thumbB || !pipA || !pipB || !indexA || !indexB) {
    return null;
  }

  const avgPalm = (getPalmSize(handA, aspect) + getPalmSize(handB, aspect)) / 2;
  const thumbPairDist = distAspect(thumbA, thumbB, aspect);
  const indexPairDist = distAspect(indexA, indexB, aspect);

  if (
    thumbPairDist / avgPalm > VISION_THRESHOLDS.LOVE_THUMB_PAIR_PALM_RATIO ||
    indexPairDist / avgPalm > VISION_THRESHOLDS.LOVE_INDEX_PAIR_PALM_RATIO
  ) {
    return null;
  }

  const avgIndexY = (indexA.y + indexB.y) / 2;
  const avgThumbY = (thumbA.y + thumbB.y) / 2;
  if (avgIndexY >= avgThumbY - 0.03) {
    return null;
  }

  const pipPairDist = distAspect(pipA, pipB, aspect);
  const wristPairDist = distAspect(wristA, wristB, aspect);
  if (
    pipPairDist <= Math.max(indexPairDist, 0.02) * VISION_THRESHOLDS.LOVE_CAVITY_PIP_RATIO ||
    wristPairDist <= avgPalm * VISION_THRESHOLDS.LOVE_WRIST_SPREAD_PALM_RATIO
  ) {
    return null;
  }

  // Spawn right in the middle of the open hand-heart hole (between top index arch & bottom thumb tip)
  return {
    x: (thumbA.x + thumbB.x + indexA.x + indexB.x) / 4,
    y: (thumbA.y + thumbB.y + indexA.y + indexB.y) / 4,
  };
}

export function classifyGesture(
  hands: readonly HandLandmarks[],
  aspectRatio = 16 / 9
): GestureClassificationResult {
  if (hands.length === 0) {
    return { gesture: null, confidence: 0 };
  }

  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0.2 ? aspectRatio : 16 / 9;

  // Single hand in frame: supports 1-handed Neon Laser pose (e.g. Photo #3)
  if (hands.length === 1) {
    const hand = hands[0];
    if (hand && hand.length >= 21 && isSingleHandNeonLaser(hand, safeAspect)) {
      return {
        gesture: 'NEON_LASER',
        confidence: 0.92,
      };
    }
    return { gesture: null, confidence: 0 };
  }

  const handA = hands[0];
  const handB = hands[1];
  if (!handA || !handB || handA.length < 21 || handB.length < 21) {
    return { gesture: null, confidence: 0 };
  }

  // 1. Two-Handed Love (check first while hands touch at center)
  const loveAnchor = detectTwoHandedLove(handA, handB, safeAspect);
  if (loveAnchor) {
    return {
      gesture: 'LOVE',
      confidence: 0.96,
      anchor: loveAnchor,
    };
  }

  const thumbA = handA[4];
  const thumbB = handB[4];
  const avgPalm = (getPalmSize(handA, safeAspect) + getPalmSize(handB, safeAspect)) / 2;
  const handsSeparated =
    thumbA && thumbB ? distAspect(thumbA, thumbB, safeAspect) > avgPalm * 0.5 : true;

  // 2. Double Thumbs Down -> Thunderstorm Rain
  if (handsSeparated && isSingleHandThumbDown(handA, safeAspect) && isSingleHandThumbDown(handB, safeAspect)) {
    return {
      gesture: 'THUNDERSTORM',
      confidence: 0.94,
    };
  }

  // 3. Thumb & Index Raised (either both hands OR one raised hand while other rests) -> Neon Laser Show
  const laserA = isSingleHandNeonLaser(handA, safeAspect);
  const laserB = isSingleHandNeonLaser(handB, safeAspect);
  if (laserA && laserB) {
    return { gesture: 'NEON_LASER', confidence: 0.96 };
  }
  if ((laserA || laserB) && !isSingleHandThumbDown(handA, safeAspect) && !isSingleHandThumbDown(handB, safeAspect)) {
    return { gesture: 'NEON_LASER', confidence: 0.91 };
  }

  return { gesture: null, confidence: 0 };
}
