export const MAP_SIZE = 400;
export const MAP_HALF_SIZE = MAP_SIZE / 2;
export const MAX_PLAYERS_PER_MATCH = 16;

export const GRAVITY = 24;
export const PLAYER_RADIUS = 0.45;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_CROUCH_HEIGHT = 1.15;
export const PLAYER_PRONE_HEIGHT = 0.55;
export const PLAYER_WALK_SPEED = 5.5;
export const PLAYER_SPRINT_SPEED = 8.2;
export const PLAYER_CROUCH_SPEED = 3.2;
export const PLAYER_PRONE_SPEED = 1.8;
export const PLAYER_JUMP_VELOCITY = 8.8;

export type TeamId = 'alpha' | 'bravo';
export type PlayerStance = 'stand' | 'crouch' | 'prone';

export const MAX_HP = 100;
export const HEADSHOT_MULTIPLIER = 1.75;
export const RESPAWN_DELAY_MS = 4000;
export const TDM_SCORE_LIMIT = 40;
export const MATCH_DURATION_SEC = 300;
export const SERVER_TICK_RATE = 20;

export interface SpawnPoint {
  x: number;
  z: number;
  yaw: number; // Mesh yaw in radians (+Z local front)
}

// Alpha team deploys on the South bank facing North toward the Steel Truss Bridge
export const ALPHA_SPAWNS: readonly SpawnPoint[] = [
  { x: -2.2, z: 44.5, yaw: Math.PI },
  { x: -10.5, z: 51.0, yaw: Math.PI },
  { x: 9.5, z: 50.5, yaw: Math.PI },
  { x: -22.0, z: 46.0, yaw: Math.PI * 0.9 },
  { x: 22.0, z: 46.5, yaw: Math.PI * 1.1 },
  { x: -4.5, z: 58.0, yaw: Math.PI },
  { x: 6.5, z: 58.5, yaw: Math.PI },
  { x: -16.0, z: 62.0, yaw: Math.PI }
];

// Bravo team deploys on the North bank facing South toward the Steel Truss Bridge
export const BRAVO_SPAWNS: readonly SpawnPoint[] = [
  { x: 2.2, z: -44.5, yaw: 0 },
  { x: 10.5, z: -51.0, yaw: 0 },
  { x: -9.5, z: -50.5, yaw: 0 },
  { x: 22.0, z: -46.0, yaw: -0.25 },
  { x: -22.0, z: -46.5, yaw: 0.25 },
  { x: 4.5, z: -58.0, yaw: 0 },
  { x: -6.5, z: -58.5, yaw: 0 },
  { x: 16.0, z: -62.0, yaw: 0 }
];
