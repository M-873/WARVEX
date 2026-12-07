import {
  ALPHA_SPAWNS,
  BRAVO_SPAWNS,
  HEADSHOT_MULTIPLIER,
  MAP_HALF_SIZE,
  MATCH_DURATION_SEC,
  MAX_HP,
  MAX_PLAYERS_PER_MATCH,
  PLAYER_CROUCH_SPEED,
  PLAYER_HEIGHT,
  PLAYER_WALK_SPEED,
  RESPAWN_DELAY_MS,
  TDM_SCORE_LIMIT,
  TeamId
} from './constants/game';
import { WEAPON_SPECS, WeaponId } from './constants/weapons';
import { KillFeedEntry, NetPlayerState, Vec3 } from './protocol';
import { getBasicSupportHeightAt, getRiverCenterZ, WATER_LEVEL } from './terrainMath';

interface SimPlayer extends NetPlayerState {
  respawnAt: number;
  lastFireAt: number;
  pendingShotTokens: number;
  targetX: number;
  targetZ: number;
  strafeSign: number;
  decisionTimer: number;
  burstRemaining: number;
  burstCooldown: number;
  preferredWeapon: WeaponId;
}

export interface SimulationCallbacks {
  onFireEvent?: (shooterId: string, weapon: WeaponId, origin: Vec3, dir: Vec3) => void;
  onHitConfirm?: (shooterId: string, targetId: string, damage: number, headshot: boolean, killed: boolean) => void;
  onDamageTaken?: (targetId: string, attackerId: string, damage: number, hp: number, origin: Vec3) => void;
  onKillFeed?: (entry: KillFeedEntry) => void;
  onRespawn?: (playerId: string, position: Vec3, yaw: number, hp: number) => void;
}

const BOT_NAMES_ALPHA = [
  'Ghost_BD',
  'Viper_71',
  'Sniper_Rafiq',
  'Falcon_X',
  'Titan_BD',
  'Rex_99',
  'Blaze_Alpha',
  'Shadow_Delta'
];

const BOT_NAMES_BRAVO = [
  'Kobra_99',
  'Reaper_X',
  'Wolf_North',
  'Phantom_K',
  'Hunter_BD',
  'Storm_Bravo',
  'Venom_07',
  'Cobra_Sniper'
];

/**
 * Deterministic 8v8 (16-player) TDM Match Simulation shared between
 * the authoritative WebSocket server and local offline bot skirmish mode.
 */
export class TdmMatchSimulation {
  private readonly players = new Map<string, SimPlayer>();
  private scores = { alpha: 0, bravo: 0 };
  private matchState: 'playing' | 'ended' = 'playing';
  private winner: TeamId | 'draw' | null = null;
  private matchTimeRemainingSec = MATCH_DURATION_SEC;
  private matchResetAt = 0;
  private botCounter = 0;
  private spawnIndex = { alpha: 0, bravo: 0 };

  constructor(
    private readonly targetCombatants = MAX_PLAYERS_PER_MATCH,
    private readonly callbacks: SimulationCallbacks = {}
  ) {
    this.rebalanceBots(Date.now());
  }

  public addHuman(id: string, name: string, preferredTeam?: TeamId): SimPlayer {
    const existing = this.players.get(id);
    if (existing) return existing;

    // Count humans per team for balanced 8v8 assignment
    const teamCounts = this.getHumanCounts();
    let team: TeamId = preferredTeam ?? (teamCounts.alpha <= teamCounts.bravo ? 'alpha' : 'bravo');
    const totalTeamCount = this.getTeamCount(team);
    if (totalTeamCount >= MAX_PLAYERS_PER_MATCH / 2) {
      const other: TeamId = team === 'alpha' ? 'bravo' : 'alpha';
      if (this.getTeamCount(other) < MAX_PLAYERS_PER_MATCH / 2) {
        team = other;
      }
    }

    // Evict a bot on that team if needed to stay within MAX_PLAYERS_PER_MATCH
    if (this.players.size >= MAX_PLAYERS_PER_MATCH) {
      this.evictOneBot(team);
    }

    const sp = this.pickSpawn(team);
    const y = getBasicSupportHeightAt(sp.x, sp.z, 20);
    const player: SimPlayer = {
      id,
      name: name.trim().slice(0, 18) || 'Soldier',
      team,
      isBot: false,
      alive: true,
      hp: MAX_HP,
      kills: 0,
      deaths: 0,
      x: sp.x,
      y,
      z: sp.z,
      yaw: sp.yaw,
      pitch: 0,
      vx: 0,
      vz: 0,
      weapon: 'ump9',
      stance: 'stand',
      isSwimming: false,
      isScoped: false,
      isReloading: false,
      respawnAt: 0,
      lastFireAt: 0,
      pendingShotTokens: 0,
      targetX: sp.x,
      targetZ: sp.z,
      strafeSign: 1,
      decisionTimer: 0,
      burstRemaining: 0,
      burstCooldown: 0,
      preferredWeapon: 'ump9'
    };

    this.players.set(id, player);
    this.rebalanceBots(Date.now());
    return player;
  }

  public removePlayer(id: string): void {
    this.players.delete(id);
    this.rebalanceBots(Date.now());
  }

  public updateHumanState(
    id: string,
    state: Pick<
      NetPlayerState,
      'x' | 'y' | 'z' | 'yaw' | 'pitch' | 'vx' | 'vz' | 'weapon' | 'stance' | 'isSwimming' | 'isScoped' | 'isReloading'
    >
  ): void {
    const p = this.players.get(id);
    if (!p || !p.alive || this.matchState !== 'playing') return;

    p.x = Math.max(-MAP_HALF_SIZE + 4, Math.min(MAP_HALF_SIZE - 4, state.x));
    p.z = Math.max(-MAP_HALF_SIZE + 4, Math.min(MAP_HALF_SIZE - 4, state.z));
    p.y = Math.max(-5, Math.min(45, state.y));
    p.yaw = state.yaw;
    p.pitch = state.pitch;
    p.vx = state.vx;
    p.vz = state.vz;
    p.weapon = state.weapon;
    p.stance = state.stance;
    p.isSwimming = state.isSwimming;
    p.isScoped = state.isScoped;
    p.isReloading = state.isReloading;
  }

  public handleFire(
    shooterId: string,
    origin: Vec3,
    dir: Vec3,
    weapon: WeaponId,
    now: number,
    hitPlayerId?: string,
    hitPoint?: Vec3,
    headshot = false
  ): void {
    const shooter = this.players.get(shooterId);
    if (!shooter || !shooter.alive || this.matchState !== 'playing') return;

    const spec = WEAPON_SPECS[weapon];
    if (now - shooter.lastFireAt < spec.fireIntervalMs * 0.72) return;
    shooter.lastFireAt = now;
    shooter.weapon = weapon;

    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const ndir = { x: dir.x / len, y: dir.y / len, z: dir.z / len };
    this.callbacks.onFireEvent?.(shooterId, weapon, origin, ndir);

    if (hitPlayerId && hitPoint) {
      this.applyHitInternal(shooter, hitPlayerId, weapon, origin, hitPoint, headshot, now);
    } else {
      shooter.pendingShotTokens = Math.min(8, shooter.pendingShotTokens + 1);
    }
  }

  public handleHit(
    shooterId: string,
    targetId: string,
    weapon: WeaponId,
    origin: Vec3,
    hitPoint: Vec3,
    headshot: boolean,
    now: number
  ): void {
    const shooter = this.players.get(shooterId);
    if (!shooter || !shooter.alive || this.matchState !== 'playing') return;
    if (shooter.pendingShotTokens <= 0) return;
    shooter.pendingShotTokens--;
    this.applyHitInternal(shooter, targetId, weapon, origin, hitPoint, headshot, now);
  }

  private applyHitInternal(
    shooter: SimPlayer,
    hitPlayerId: string,
    weapon: WeaponId,
    origin: Vec3,
    hitPoint: Vec3,
    headshot: boolean,
    now: number
  ): void {
    const spec = WEAPON_SPECS[weapon];
    const target = this.players.get(hitPlayerId);
    if (!target || !target.alive || target.team === shooter.team) return;

    const distToTarget = Math.hypot(target.x - origin.x, target.y + 1.1 - origin.y, target.z - origin.z);
    if (distToTarget > spec.range + 14) return;

    const hitErr = Math.hypot(hitPoint.x - target.x, hitPoint.z - target.z);
    if (hitErr > 3.2) return;

    const dmg = Math.round(spec.damage * (headshot ? HEADSHOT_MULTIPLIER : 1));
    this.applyDamage(shooter, target, dmg, weapon, headshot, origin, now);
  }

  public handleFragExplosion(throwerId: string, center: Vec3, now: number): void {
    const thrower = this.players.get(throwerId);
    if (!thrower || this.matchState !== 'playing') return;

    const radius = 8.0;
    for (const victim of this.players.values()) {
      if (!victim.alive || victim.team === thrower.team) continue;
      const d = Math.hypot(victim.x - center.x, victim.y + 0.9 - center.y, victim.z - center.z);
      if (d <= radius) {
        const dmg = Math.round(115 * (1 - d / radius));
        if (dmg > 4) {
          this.applyDamage(thrower, victim, dmg, 'frag', false, center, now);
        }
      }
    }
  }

  public tick(dt: number, now: number): void {
    if (this.matchState === 'ended') {
      if (now >= this.matchResetAt) {
        this.resetMatch(now);
      }
      return;
    }

    this.matchTimeRemainingSec = Math.max(0, this.matchTimeRemainingSec - dt);
    if (this.matchTimeRemainingSec <= 0) {
      this.endMatch(now);
      return;
    }

    for (const p of this.players.values()) {
      if (!p.alive && now >= p.respawnAt) {
        this.respawnPlayer(p);
      }
      if (p.isBot && p.alive) {
        this.updateBot(p, dt, now);
      }
    }
  }

  public getSnapshot(now: number) {
    return {
      serverTime: now,
      matchState: this.matchState,
      winner: this.winner,
      timeRemainingSec: Math.ceil(this.matchTimeRemainingSec),
      scores: { ...this.scores },
      players: Array.from(this.players.values()).map((p): NetPlayerState => ({
        id: p.id,
        name: p.name,
        team: p.team,
        isBot: p.isBot,
        alive: p.alive,
        hp: p.hp,
        kills: p.kills,
        deaths: p.deaths,
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: p.yaw,
        pitch: p.pitch,
        vx: p.vx,
        vz: p.vz,
        weapon: p.weapon,
        stance: p.stance,
        isSwimming: p.isSwimming,
        isScoped: p.isScoped,
        isReloading: p.isReloading
      }))
    };
  }

  public getHumanCount(): number {
    let n = 0;
    for (const p of this.players.values()) {
      if (!p.isBot) n++;
    }
    return n;
  }

  private applyDamage(
    attacker: SimPlayer,
    victim: SimPlayer,
    damage: number,
    weapon: WeaponId | 'frag',
    headshot: boolean,
    origin: Vec3,
    now: number
  ): void {
    if (!victim.alive) return;
    victim.hp = Math.max(0, victim.hp - damage);
    const killed = victim.hp <= 0;

    this.callbacks.onHitConfirm?.(attacker.id, victim.id, damage, headshot, killed);
    this.callbacks.onDamageTaken?.(victim.id, attacker.id, damage, victim.hp, origin);

    if (killed) {
      victim.alive = false;
      victim.deaths++;
      victim.respawnAt = now + RESPAWN_DELAY_MS;
      victim.vx = 0;
      victim.vz = 0;

      if (attacker.id !== victim.id) {
        attacker.kills++;
        this.scores[attacker.team]++;
      }

      this.callbacks.onKillFeed?.({
        killerId: attacker.id,
        killerName: attacker.name,
        killerTeam: attacker.team,
        victimId: victim.id,
        victimName: victim.name,
        victimTeam: victim.team,
        weapon,
        headshot
      });

      if (this.scores[attacker.team] >= TDM_SCORE_LIMIT) {
        this.endMatch(now);
      }
    }
  }

  private respawnPlayer(p: SimPlayer): void {
    const sp = this.pickSpawn(p.team);
    p.alive = true;
    p.hp = MAX_HP;
    p.x = sp.x;
    p.z = sp.z;
    p.y = getBasicSupportHeightAt(sp.x, sp.z, 20);
    p.yaw = sp.yaw;
    p.pitch = 0;
    p.vx = 0;
    p.vz = 0;
    p.stance = 'stand';
    p.isSwimming = false;
    p.isScoped = false;
    p.isReloading = false;
    p.decisionTimer = 0;
    this.callbacks.onRespawn?.(p.id, { x: p.x, y: p.y, z: p.z }, p.yaw, p.hp);
  }

  private endMatch(now: number): void {
    this.matchState = 'ended';
    this.winner =
      this.scores.alpha > this.scores.bravo
        ? 'alpha'
        : this.scores.bravo > this.scores.alpha
          ? 'bravo'
          : 'draw';
    this.matchResetAt = now + 8000;
  }

  private resetMatch(now: number): void {
    this.scores = { alpha: 0, bravo: 0 };
    this.matchState = 'playing';
    this.winner = null;
    this.matchTimeRemainingSec = MATCH_DURATION_SEC;
    for (const p of this.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.lastFireAt = now;
      this.respawnPlayer(p);
    }
  }

  private updateBot(bot: SimPlayer, dt: number, now: number): void {
    // 1. Find nearest visible enemy
    let bestTarget: SimPlayer | null = null;
    let bestDist = 115;

    for (const other of this.players.values()) {
      if (!other.alive || other.team === bot.team) continue;
      const d = Math.hypot(other.x - bot.x, other.y - bot.y, other.z - bot.z);
      if (d < bestDist && this.hasRoughLineOfSight(bot, other)) {
        bestDist = d;
        bestTarget = other;
      }
    }

    // 2. Choose bridge/riverbank patrol waypoint periodically
    bot.decisionTimer -= dt;
    if (bot.decisionTimer <= 0 || Math.hypot(bot.targetX - bot.x, bot.targetZ - bot.z) < 2.5) {
      bot.decisionTimer = 2.0 + Math.random() * 2.5;
      bot.strafeSign = Math.random() < 0.5 ? -1 : 1;

      if (bestTarget && bestDist < 55) {
        // Hold bridge/cover engagement distance around target without jumping off bridge
        bot.targetX = Math.max(-4.0, Math.min(4.0, bestTarget.x + bot.strafeSign * 2.5));
        bot.targetZ = bot.z + (bestTarget.z > bot.z ? 3.5 : -3.5);
      } else {
        this.pickTacticalBridgeWaypoint(bot);
      }
    }

    // 3. Move smoothly along terrain/bridge deck
    const dx = bot.targetX - bot.x;
    const dz = bot.targetZ - bot.z;
    const dist = Math.hypot(dx, dz);

    let moveX = 0;
    let moveZ = 0;
    if (dist > 0.5) {
      const nx = dx / dist;
      const nz = dz / dist;
      const engaging = Boolean(bestTarget && bestDist < 65);
      bot.stance = engaging && Math.random() < 0.01 ? (bot.stance === 'crouch' ? 'stand' : 'crouch') : engaging ? bot.stance : 'stand';
      const moveSpeed = bot.stance === 'crouch' ? PLAYER_CROUCH_SPEED : PLAYER_WALK_SPEED * 0.92;

      if (engaging && bestTarget) {
        // Strafe while aiming at enemy
        const tx = bestTarget.x - bot.x;
        const tz = bestTarget.z - bot.z;
        const tLen = Math.hypot(tx, tz) || 1;
        const perpX = (-tz / tLen) * bot.strafeSign;
        const perpZ = (tx / tLen) * bot.strafeSign;
        const pushFactor = bestDist > 32 ? 0.55 : bestDist < 14 ? -0.35 : 0.15;
        moveX = (perpX * 0.75 + (tx / tLen) * pushFactor) * moveSpeed;
        moveZ = (perpZ * 0.75 + (tz / tLen) * pushFactor) * moveSpeed;
      } else {
        moveX = nx * moveSpeed;
        moveZ = nz * moveSpeed;
      }

      const nextX = bot.x + moveX * dt;
      const nextZ = bot.z + moveZ * dt;
      const nextY = getBasicSupportHeightAt(nextX, nextZ, bot.y);

      // Avoid stepping into deep water accidentally unless swimming already
      if (nextY >= WATER_LEVEL - 0.65 || bot.y < WATER_LEVEL - 0.5) {
        bot.x = Math.max(-MAP_HALF_SIZE + 8, Math.min(MAP_HALF_SIZE - 8, nextX));
        bot.z = Math.max(-MAP_HALF_SIZE + 8, Math.min(MAP_HALF_SIZE - 8, nextZ));
        bot.y = Math.max(WATER_LEVEL - 1.12, nextY);
        bot.isSwimming = bot.y < WATER_LEVEL - 0.85;
      } else {
        // Steer back toward bridge lane
        bot.decisionTimer = 0;
        moveX = 0;
        moveZ = 0;
      }
    }

    bot.vx = moveX;
    bot.vz = moveZ;

    // 4. Aim & fire realistic bursts
    if (bestTarget && !bot.isSwimming) {
      const aimDx = bestTarget.x - bot.x;
      const aimDz = bestTarget.z - bot.z;
      const aimDy = bestTarget.y + 1.25 - (bot.y + 1.35);
      const horiz = Math.hypot(aimDx, aimDz) || 1;
      bot.yaw = Math.atan2(aimDx, aimDz);
      bot.pitch = -Math.atan2(aimDy, horiz);
      bot.isScoped = bot.weapon === 'awm' && bestDist > 35;

      const spec = WEAPON_SPECS[bot.weapon];
      if (bot.burstCooldown > 0) {
        bot.burstCooldown -= dt;
      } else if (now - bot.lastFireAt >= spec.fireIntervalMs * (bot.weapon === 'awm' ? 1.45 : 1.35)) {
        if (bot.burstRemaining <= 0) {
          bot.burstRemaining = bot.weapon === 'awm' ? 1 : 3 + Math.floor(Math.random() * 3);
        }

        const origin: Vec3 = {
          x: bot.x + Math.sin(bot.yaw) * 0.5,
          y: bot.y + (bot.stance === 'crouch' ? 0.95 : 1.38),
          z: bot.z + Math.cos(bot.yaw) * 0.5
        };

        const aimErr = bot.weapon === 'awm' ? 0.032 : 0.055;
        const dirLen = Math.hypot(aimDx, aimDy, aimDz) || 1;
        const dir: Vec3 = {
          x: aimDx / dirLen + (Math.random() - 0.5) * aimErr,
          y: aimDy / dirLen + (Math.random() - 0.5) * aimErr * 0.65,
          z: aimDz / dirLen + (Math.random() - 0.5) * aimErr
        };

        // Probabilistic realistic hit check against target
        const hitChance = Math.max(0.08, (bot.weapon === 'awm' ? 0.42 : 0.24) * (1 - bestDist / 140));
        const didHit = Math.random() < hitChance;
        const isHeadshot = didHit && Math.random() < 0.14;

        this.handleFire(
          bot.id,
          origin,
          dir,
          bot.weapon,
          now,
          didHit ? bestTarget.id : undefined,
          didHit ? { x: bestTarget.x, y: bestTarget.y + (isHeadshot ? 1.55 : 1.05), z: bestTarget.z } : undefined,
          isHeadshot
        );

        bot.burstRemaining--;
        if (bot.burstRemaining <= 0) {
          bot.burstCooldown = bot.weapon === 'awm' ? 1.1 : 0.65 + Math.random() * 0.85;
        }
      }
    } else if (Math.hypot(moveX, moveZ) > 0.2) {
      bot.yaw = Math.atan2(moveX, moveZ);
      bot.pitch = 0;
      bot.isScoped = false;
    }
  }

  private pickTacticalBridgeWaypoint(bot: SimPlayer): void {
    const dirToEnemy = bot.team === 'alpha' ? -1 : 1;
    const onBridgeCorridor = Math.abs(bot.x) < 4.5 && Math.abs(bot.z) < 48;

    if (onBridgeCorridor) {
      // Advance across bridge lanes using UAZ/barrier lanes
      const nextZ = bot.z + dirToEnemy * (14 + Math.random() * 14);
      if (Math.abs(nextZ) > 46) {
        bot.targetX = (Math.random() - 0.5) * 28;
        bot.targetZ = dirToEnemy * 42;
      } else {
        bot.targetX = (Math.random() - 0.5) * 6.4;
        bot.targetZ = nextZ;
      }
      return;
    }

    // 72% route onto the main PUBG Steel Truss Bridge, 28% flank east footbridge / riverbanks
    if (Math.random() < 0.72) {
      if ((bot.team === 'alpha' && bot.z > 38) || (bot.team === 'bravo' && bot.z < -38)) {
        bot.targetX = (Math.random() - 0.5) * 5.0;
        bot.targetZ = bot.team === 'alpha' ? 34 : -34;
      } else {
        bot.targetX = (Math.random() - 0.5) * 5.0;
        bot.targetZ = (Math.random() - 0.5) * 24;
      }
    } else {
      // East footbridge crossing (x = 92) or riverbank ridge patrol
      const rcZ = getRiverCenterZ(92);
      if (Math.abs(bot.x - 92) < 12) {
        bot.targetX = 92 + (Math.random() - 0.5) * 1.6;
        bot.targetZ = rcZ + dirToEnemy * 26;
      } else {
        bot.targetX = (Math.random() < 0.5 ? -1 : 1) * (20 + Math.random() * 24);
        bot.targetZ = bot.team === 'alpha' ? 32 + Math.random() * 16 : -32 - Math.random() * 16;
      }
    }
  }

  private hasRoughLineOfSight(a: SimPlayer, b: SimPlayer): boolean {
    const steps = 6;
    const ay = a.y + 1.35;
    const by = b.y + 1.35;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = a.x + (b.x - a.x) * t;
      const sz = a.z + (b.z - a.z) * t;
      const sy = ay + (by - ay) * t;
      const ground = getBasicSupportHeightAt(sx, sz, Math.max(ay, by));
      if (ground > sy + 0.35) return false;
    }
    return true;
  }

  private rebalanceBots(now: number): void {
    const targetPerTeam = Math.floor(this.targetCombatants / 2);

    for (const team of ['alpha', 'bravo'] as const) {
      while (this.getTeamCount(team) > targetPerTeam) {
        if (!this.evictOneBot(team)) break;
      }
      while (this.getTeamCount(team) < targetPerTeam && this.players.size < MAX_PLAYERS_PER_MATCH) {
        this.spawnBot(team, now);
      }
    }
  }

  private spawnBot(team: TeamId, now: number): void {
    const idx = this.botCounter++;
    const names = team === 'alpha' ? BOT_NAMES_ALPHA : BOT_NAMES_BRAVO;
    const name = names[idx % names.length];
    const sp = this.pickSpawn(team);
    const y = getBasicSupportHeightAt(sp.x, sp.z, 20);
    const preferredWeapon: WeaponId = idx % 4 === 3 ? 'awm' : 'ump9';

    const bot: SimPlayer = {
      id: `bot_${team}_${idx}`,
      name,
      team,
      isBot: true,
      alive: true,
      hp: MAX_HP,
      kills: 0,
      deaths: 0,
      x: sp.x,
      y,
      z: sp.z,
      yaw: sp.yaw,
      pitch: 0,
      vx: 0,
      vz: 0,
      weapon: preferredWeapon,
      stance: 'stand',
      isSwimming: false,
      isScoped: false,
      isReloading: false,
      respawnAt: 0,
      lastFireAt: now,
      pendingShotTokens: 0,
      targetX: 0,
      targetZ: team === 'alpha' ? 24 : -24,
      strafeSign: idx % 2 === 0 ? 1 : -1,
      decisionTimer: Math.random() * 1.5,
      burstRemaining: 0,
      burstCooldown: 0.4 + Math.random(),
      preferredWeapon
    };

    this.players.set(bot.id, bot);
  }

  private evictOneBot(team: TeamId): boolean {
    for (const [id, p] of this.players) {
      if (p.isBot && p.team === team) {
        this.players.delete(id);
        return true;
      }
    }
    return false;
  }

  private getTeamCount(team: TeamId): number {
    let c = 0;
    for (const p of this.players.values()) {
      if (p.team === team) c++;
    }
    return c;
  }

  private getHumanCounts(): { alpha: number; bravo: number } {
    const counts = { alpha: 0, bravo: 0 };
    for (const p of this.players.values()) {
      if (!p.isBot) counts[p.team]++;
    }
    return counts;
  }

  private pickSpawn(team: TeamId) {
    const pool = team === 'alpha' ? ALPHA_SPAWNS : BRAVO_SPAWNS;
    const i = this.spawnIndex[team] % pool.length;
    this.spawnIndex[team]++;
    const base = pool[i];
    return {
      x: base.x + (Math.random() - 0.5) * 2.2,
      z: base.z + (Math.random() - 0.5) * 2.2,
      yaw: base.yaw
    };
  }
}

export { PLAYER_HEIGHT };
