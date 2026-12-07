import { PlayerStance, TeamId } from './constants/game';
import { GrenadeType, WeaponId } from './constants/weapons';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface NetPlayerState {
  id: string;
  name: string;
  team: TeamId;
  isBot: boolean;
  alive: boolean;
  hp: number;
  kills: number;
  deaths: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  vx: number;
  vz: number;
  weapon: WeaponId;
  stance: PlayerStance;
  isSwimming: boolean;
  isScoped: boolean;
  isReloading: boolean;
}

export interface KillFeedEntry {
  killerId: string;
  killerName: string;
  killerTeam: TeamId;
  victimId: string;
  victimName: string;
  victimTeam: TeamId;
  weapon: WeaponId | 'frag';
  headshot: boolean;
}

export type ClientMessage =
  | {
      type: 'join';
      name: string;
      roomId?: string;
      preferredTeam?: TeamId;
    }
  | {
      type: 'state';
      x: number;
      y: number;
      z: number;
      yaw: number;
      pitch: number;
      vx: number;
      vz: number;
      weapon: WeaponId;
      stance: PlayerStance;
      isSwimming: boolean;
      isScoped: boolean;
      isReloading: boolean;
    }
  | {
      type: 'fire';
      origin: Vec3;
      dir: Vec3;
      weapon: WeaponId;
    }
  | {
      type: 'hit';
      targetId: string;
      weapon: WeaponId;
      origin: Vec3;
      hitPoint: Vec3;
      headshot: boolean;
    }
  | {
      type: 'grenade';
      grenadeType: GrenadeType;
      origin: Vec3;
      velocity: Vec3;
    }
  | {
      type: 'ping';
      t: number;
    };

export type ServerMessage =
  | {
      type: 'welcome';
      playerId: string;
      team: TeamId;
      tickRate: number;
      scoreLimit: number;
      spawn: Vec3;
      spawnYaw: number;
    }
  | {
      type: 'snapshot';
      serverTime: number;
      matchState: 'playing' | 'ended';
      winner: TeamId | 'draw' | null;
      timeRemainingSec: number;
      scores: { alpha: number; bravo: number };
      players: NetPlayerState[];
    }
  | {
      type: 'fire_event';
      shooterId: string;
      weapon: WeaponId;
      origin: Vec3;
      dir: Vec3;
    }
  | {
      type: 'grenade_event';
      throwerId: string;
      grenadeType: GrenadeType;
      origin: Vec3;
      velocity: Vec3;
    }
  | {
      type: 'hit_confirm';
      targetId: string;
      damage: number;
      headshot: boolean;
      killed: boolean;
    }
  | {
      type: 'damage_taken';
      attackerId: string;
      damage: number;
      hp: number;
      origin: Vec3;
    }
  | {
      type: 'kill_feed';
      entry: KillFeedEntry;
    }
  | {
      type: 'respawn';
      position: Vec3;
      yaw: number;
      hp: number;
    }
  | {
      type: 'pong';
      t: number;
    };
