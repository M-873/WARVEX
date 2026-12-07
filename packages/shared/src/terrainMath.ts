import { MAP_HALF_SIZE } from './constants/game';

export const WATER_LEVEL = 0.0;
export const BRIDGE_HALF_LENGTH = 36.5;
export const BRIDGE_HALF_WIDTH = 5.4;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

/**
 * Center Z coordinate of the meandering East-West river at X.
 * Passes cleanly through z = 0 at x = 0 right beneath the main steel bridge.
 */
export function getRiverCenterZ(x: number): number {
  return Math.sin(x * 0.015) * 18 + Math.sin(x * 0.032) * 3.5;
}

/**
 * Half-width of the river channel at X (water surface width ~38-44m).
 */
export function getRiverHalfWidth(x: number): number {
  return 20.5 + Math.sin(x * 0.021 + 0.7) * 2.4;
}

/**
 * Perpendicular distance from (x, z) to the meandering river centerline.
 */
export function getRiverDistance(x: number, z: number): number {
  const centerZ = getRiverCenterZ(x);
  const slope = 0.015 * 18 * Math.cos(x * 0.015) + 0.032 * 3.5 * Math.cos(x * 0.032);
  return Math.abs(z - centerZ) / Math.sqrt(1 + slope * slope);
}

/**
 * Main North-South highway centerline X coordinate at Z.
 * Straight through x = 0 across the bridge and approach embankments (|z| <= 58).
 */
export function getRoadCenterX(z: number): number {
  if (Math.abs(z) <= 58) return 0;
  if (z > 58) {
    return 36 * smoothstep(z, 58, 165);
  }
  return -36 * smoothstep(-z, 58, 165);
}

/**
 * Cambered deck surface height of the main steel bridge along Z.
 */
export function getBridgeDeckY(z: number): number {
  const t = Math.min(1, Math.abs(z) / BRIDGE_HALF_LENGTH);
  return 5.4 + 0.58 * (1 - t * t);
}

/**
 * Shared analytical terrain height at (x, z) used identically by client and server.
 */
export function getTerrainHeightAt(x: number, z: number): number {
  const hillA = 23.5 * Math.exp(-((x + 115) ** 2 + (z + 102) ** 2) / (2 * 44 ** 2));
  const hillB = 23.5 * Math.exp(-((x - 115) ** 2 + (z - 102) ** 2) / (2 * 44 ** 2));

  const ridgeA = 8.5 * Math.exp(-((x + 78) ** 2 + (z - 108) ** 2) / (2 * 32 ** 2));
  const ridgeB = 8.5 * Math.exp(-((x - 78) ** 2 + (z + 108) ** 2) / (2 * 32 ** 2));

  const undulation =
    Math.sin(x * 0.032) * Math.cos(z * 0.032) * 1.55 +
    Math.sin(x * 0.075 + 1.1) * Math.sin(z * 0.068) * 0.55;

  const roadX = getRoadCenterX(z);
  const roadFlatten = smoothstep(Math.abs(x - roadX), 6, 18);

  const maxAxis = Math.max(Math.abs(x), Math.abs(z));
  const edgeFalloff =
    maxAxis > MAP_HALF_SIZE - 24
      ? smoothstep(maxAxis, MAP_HALF_SIZE - 24, MAP_HALF_SIZE) * 7.2
      : 0;

  const landHeight =
    3.25 + hillA + hillB + ridgeA + ridgeB + undulation * (0.35 + 0.65 * roadFlatten) - edgeFalloff;

  const dRiver = getRiverDistance(x, z);
  const halfW = getRiverHalfWidth(x);
  const bankSlope = smoothstep(dRiver, 9.5, halfW + 8.5);
  const riverBed = -2.65 + 0.32 * Math.sin(x * 0.09) * Math.cos(z * 0.11);
  const naturalY = lerp(riverBed, landHeight, bankSlope);

  const absZ = Math.abs(z);
  const absX = Math.abs(x);
  if (absX < 12.2 && absZ > 32.0 && absZ < 55.0) {
    const emX = 1 - smoothstep(absX, 5.4, 12.0);
    const emZFront = 1 - smoothstep(absZ, 36.2, 54.0);
    const emZBack = smoothstep(absZ, 32.2, 35.8);
    const embankWeight = emX * emZFront * emZBack;
    return lerp(naturalY, Math.max(naturalY, 5.38), embankWeight);
  }

  return naturalY;
}

/**
 * Walkable elevation query including bridge roadway/sidewalks & terrain.
 */
export function getBasicSupportHeightAt(x: number, z: number, feetY: number, maxStepUp = 0.95): number {
  let y = getTerrainHeightAt(x, z);
  if (Math.abs(x) <= BRIDGE_HALF_WIDTH + 0.15 && Math.abs(z) <= BRIDGE_HALF_LENGTH + 0.4) {
    const deckY = getBridgeDeckY(z) + (Math.abs(x) > 4.45 ? 0.22 : 0);
    if (deckY <= feetY + maxStepUp && deckY > y) {
      y = deckY;
    }
  }
  return clamp(y, -10, 50);
}
