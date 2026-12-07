import {
  ClientMessage,
  GrenadeType,
  KillFeedEntry,
  MAX_PLAYERS_PER_MATCH,
  NetPlayerState,
  PlayerStance,
  SERVER_TICK_RATE,
  ServerMessage,
  TDM_SCORE_LIMIT,
  TdmMatchSimulation,
  TeamId,
  Vec3,
  WeaponId
} from '@browser-tdm/shared';

export type MatchMode = 'offline' | 'online';

export interface SnapshotPayload {
  serverTime: number;
  matchState: 'playing' | 'ended';
  winner: TeamId | 'draw' | null;
  timeRemainingSec: number;
  scores: { alpha: number; bravo: number };
  players: NetPlayerState[];
}

export interface MatchSessionCallbacks {
  onWelcome: (playerId: string, team: TeamId, spawn: Vec3, spawnYaw: number, scoreLimit: number) => void;
  onSnapshot: (snap: SnapshotPayload) => void;
  onFireEvent: (shooterId: string, weapon: WeaponId, origin: Vec3, dir: Vec3) => void;
  onGrenadeEvent: (throwerId: string, grenadeType: GrenadeType, origin: Vec3, velocity: Vec3) => void;
  onHitConfirm: (targetId: string, damage: number, headshot: boolean, killed: boolean) => void;
  onDamageTaken: (attackerId: string, damage: number, hp: number, origin: Vec3) => void;
  onKillFeed: (entry: KillFeedEntry) => void;
  onRespawn: (position: Vec3, yaw: number, hp: number) => void;
  onPing?: (pingMs: number) => void;
  onStatus?: (status: string, isError?: boolean) => void;
}

/**
 * Unified TDM session handling both real-time 16-player WebSocket multiplayer
 * and zero-latency local 8v8 AI Bot skirmish mode when hosted statically.
 */
export class MatchSession {
  public mode: MatchMode = 'offline';
  public localPlayerId = 'local_player';
  public localTeam: TeamId = 'alpha';
  public connected = false;

  private ws: WebSocket | null = null;
  private localSim: TdmMatchSimulation | null = null;
  private localTickTimer = 0;
  private stateSendTimer = 0;
  private pingTimer = 0;

  constructor(private readonly callbacks: MatchSessionCallbacks) {}

  public startOffline(playerName: string, preferredTeam?: TeamId): void {
    this.stop();
    this.mode = 'offline';
    this.localPlayerId = 'local_player';

    this.localSim = new TdmMatchSimulation(MAX_PLAYERS_PER_MATCH, {
      onFireEvent: (shooterId, weapon, origin, dir) => {
        if (shooterId !== this.localPlayerId) {
          this.callbacks.onFireEvent(shooterId, weapon, origin, dir);
        }
      },
      onHitConfirm: (shooterId, targetId, damage, headshot, killed) => {
        if (shooterId === this.localPlayerId) {
          this.callbacks.onHitConfirm(targetId, damage, headshot, killed);
        }
      },
      onDamageTaken: (targetId, attackerId, damage, hp, origin) => {
        if (targetId === this.localPlayerId) {
          this.callbacks.onDamageTaken(attackerId, damage, hp, origin);
        }
      },
      onKillFeed: (entry) => this.callbacks.onKillFeed(entry),
      onRespawn: (playerId, position, yaw, hp) => {
        if (playerId === this.localPlayerId) {
          this.callbacks.onRespawn(position, yaw, hp);
        }
      }
    });

    const p = this.localSim.addHuman(this.localPlayerId, playerName, preferredTeam);
    this.localTeam = p.team;
    this.connected = true;

    this.callbacks.onStatus?.('Solo 8v8 Tactical Skirmish (16 Combatants)');
    this.callbacks.onWelcome(p.id, p.team, { x: p.x, y: p.y, z: p.z }, p.yaw, TDM_SCORE_LIMIT);
    this.callbacks.onSnapshot(this.localSim.getSnapshot(Date.now()));
  }

  public startOnline(wsUrl: string, playerName: string, roomId: string, preferredTeam?: TeamId): void {
    this.stop();
    this.mode = 'online';
    this.callbacks.onStatus?.(`Connecting to ${wsUrl}...`);

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      const timeout = window.setTimeout(() => {
        if (!this.connected && this.ws === ws) {
          ws.close();
          this.callbacks.onStatus?.('Server unreachable — try Solo 8v8 or check server URL.', true);
        }
      }, 4000);

      ws.addEventListener('open', () => {
        this.sendWs({ type: 'join', name: playerName, roomId, preferredTeam });
      });

      ws.addEventListener('message', (event) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          return;
        }

        if (msg.type === 'welcome') {
          window.clearTimeout(timeout);
          this.connected = true;
          this.localPlayerId = msg.playerId;
          this.localTeam = msg.team;
          this.callbacks.onStatus?.(`Connected (${roomId}) — Team ${msg.team.toUpperCase()}`);
          this.callbacks.onWelcome(msg.playerId, msg.team, msg.spawn, msg.spawnYaw, msg.scoreLimit);
        } else if (msg.type === 'snapshot') {
          this.callbacks.onSnapshot(msg);
        } else if (msg.type === 'fire_event') {
          this.callbacks.onFireEvent(msg.shooterId, msg.weapon, msg.origin, msg.dir);
        } else if (msg.type === 'grenade_event') {
          this.callbacks.onGrenadeEvent(msg.throwerId, msg.grenadeType, msg.origin, msg.velocity);
        } else if (msg.type === 'hit_confirm') {
          this.callbacks.onHitConfirm(msg.targetId, msg.damage, msg.headshot, msg.killed);
        } else if (msg.type === 'damage_taken') {
          this.callbacks.onDamageTaken(msg.attackerId, msg.damage, msg.hp, msg.origin);
        } else if (msg.type === 'kill_feed') {
          this.callbacks.onKillFeed(msg.entry);
        } else if (msg.type === 'respawn') {
          this.callbacks.onRespawn(msg.position, msg.yaw, msg.hp);
        } else if (msg.type === 'pong') {
          this.callbacks.onPing?.(Math.max(1, Math.round(performance.now() - msg.t)));
        }
      });

      ws.addEventListener('close', () => {
        window.clearTimeout(timeout);
        if (this.ws === ws) {
          const wasConnected = this.connected;
          this.connected = false;
          this.callbacks.onStatus?.(
            wasConnected ? 'Disconnected from server.' : 'Could not connect to server — use Solo 8v8.',
            true
          );
        }
      });

      ws.addEventListener('error', () => {
        window.clearTimeout(timeout);
        this.callbacks.onStatus?.('WebSocket connection error — switch to Solo 8v8 or verify server.', true);
      });
    } catch {
      this.callbacks.onStatus?.('Invalid WebSocket URL.', true);
    }
  }

  public update(
    dt: number,
    localState: {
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
  ): void {
    if (!this.connected) return;

    if (this.mode === 'offline' && this.localSim) {
      this.localSim.updateHumanState(this.localPlayerId, localState);
      const now = Date.now();
      this.localSim.tick(dt, now);
      this.localTickTimer += dt;
      if (this.localTickTimer >= 1 / SERVER_TICK_RATE) {
        this.localTickTimer = 0;
        this.callbacks.onSnapshot(this.localSim.getSnapshot(now));
      }
      return;
    }

    this.stateSendTimer += dt;
    if (this.stateSendTimer >= 1 / SERVER_TICK_RATE) {
      this.stateSendTimer = 0;
      this.sendWs({ type: 'state', ...localState });
    }

    this.pingTimer += dt;
    if (this.pingTimer >= 2.0) {
      this.pingTimer = 0;
      this.sendWs({ type: 'ping', t: performance.now() });
    }
  }

  public reportFire(origin: Vec3, dir: Vec3, weapon: WeaponId): void {
    if (!this.connected) return;
    if (this.mode === 'offline' && this.localSim) {
      this.localSim.handleFire(this.localPlayerId, origin, dir, weapon, Date.now());
    } else {
      this.sendWs({ type: 'fire', origin, dir, weapon });
    }
  }

  public reportHit(targetId: string, weapon: WeaponId, origin: Vec3, hitPoint: Vec3, headshot: boolean): void {
    if (!this.connected) return;
    if (this.mode === 'offline' && this.localSim) {
      this.localSim.handleHit(this.localPlayerId, targetId, weapon, origin, hitPoint, headshot, Date.now());
    } else {
      this.sendWs({ type: 'hit', targetId, weapon, origin, hitPoint, headshot });
    }
  }

  public reportGrenade(grenadeType: GrenadeType, origin: Vec3, velocity: Vec3): void {
    if (!this.connected) return;
    if (this.mode === 'online') {
      this.sendWs({ type: 'grenade', grenadeType, origin, velocity });
    }
  }

  public reportLocalFragExplosion(center: Vec3): void {
    if (this.mode === 'offline' && this.localSim) {
      this.localSim.handleFragExplosion(this.localPlayerId, center, Date.now());
    }
  }

  public stop(): void {
    this.connected = false;
    this.localSim = null;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  private sendWs(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }
}
