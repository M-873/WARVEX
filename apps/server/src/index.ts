import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ClientMessage,
  MAX_PLAYERS_PER_MATCH,
  SERVER_TICK_RATE,
  ServerMessage,
  TDM_SCORE_LIMIT,
  TdmMatchSimulation,
  Vec3
} from '@browser-tdm/shared';
import { getBasicSupportHeightAt } from '@browser-tdm/shared';

interface ConnectedClient {
  id: string;
  ws: WebSocket;
  roomId: string;
}

interface PendingFrag {
  throwerId: string;
  pos: Vec3;
  vel: Vec3;
  fuse: number;
}

class TdmRoom {
  public readonly clients = new Map<string, ConnectedClient>();
  public readonly sim: TdmMatchSimulation;
  private readonly pendingFrags: PendingFrag[] = [];
  private lastTickAt = Date.now();

  constructor(public readonly id: string) {
    this.sim = new TdmMatchSimulation(MAX_PLAYERS_PER_MATCH, {
      onFireEvent: (shooterId, weapon, origin, dir) => {
        this.broadcast({ type: 'fire_event', shooterId, weapon, origin, dir }, shooterId);
      },
      onHitConfirm: (shooterId, targetId, damage, headshot, killed) => {
        this.sendTo(shooterId, { type: 'hit_confirm', targetId, damage, headshot, killed });
      },
      onDamageTaken: (targetId, attackerId, damage, hp, origin) => {
        this.sendTo(targetId, { type: 'damage_taken', attackerId, damage, hp, origin });
      },
      onKillFeed: (entry) => {
        this.broadcast({ type: 'kill_feed', entry });
      },
      onRespawn: (playerId, position, yaw, hp) => {
        this.sendTo(playerId, { type: 'respawn', position, yaw, hp });
      }
    });
  }

  public addClient(client: ConnectedClient, name: string, preferredTeam?: 'alpha' | 'bravo'): boolean {
    if (this.sim.getHumanCount() >= MAX_PLAYERS_PER_MATCH) {
      return false;
    }
    this.clients.set(client.id, client);
    const p = this.sim.addHuman(client.id, name, preferredTeam);

    this.send(client.ws, {
      type: 'welcome',
      playerId: p.id,
      team: p.team,
      tickRate: SERVER_TICK_RATE,
      scoreLimit: TDM_SCORE_LIMIT,
      spawn: { x: p.x, y: p.y, z: p.z },
      spawnYaw: p.yaw
    });
    return true;
  }

  public removeClient(playerId: string): void {
    this.clients.delete(playerId);
    this.sim.removePlayer(playerId);
  }

  public queueFrag(throwerId: string, origin: Vec3, velocity: Vec3): void {
    this.pendingFrags.push({
      throwerId,
      pos: { ...origin },
      vel: { ...velocity },
      fuse: 2.2
    });
  }

  public step(): void {
    const now = Date.now();
    const dt = Math.min(0.1, (now - this.lastTickAt) / 1000);
    this.lastTickAt = now;

    // Step authoritative frag grenades
    for (let i = this.pendingFrags.length - 1; i >= 0; i--) {
      const f = this.pendingFrags[i];
      const prevY = f.pos.y;
      f.vel.y -= 18 * dt;
      f.pos.x += f.vel.x * dt;
      f.pos.y += f.vel.y * dt;
      f.pos.z += f.vel.z * dt;

      const groundY = getBasicSupportHeightAt(f.pos.x, f.pos.z, prevY) + 0.14;
      if (f.pos.y < groundY) {
        f.pos.y = groundY;
        f.vel.y *= -0.35;
        f.vel.x *= 0.65;
        f.vel.z *= 0.65;
      }

      f.fuse -= dt;
      if (f.fuse <= 0) {
        this.sim.handleFragExplosion(f.throwerId, f.pos, now);
        this.pendingFrags.splice(i, 1);
      }
    }

    this.sim.tick(dt, now);
    if (this.clients.size > 0) {
      const snap = this.sim.getSnapshot(now);
      this.broadcast({ type: 'snapshot', ...snap });
    }
  }

  public sendTo(playerId: string, msg: ServerMessage): void {
    const c = this.clients.get(playerId);
    if (c) this.send(c.ws, msg);
  }

  public broadcast(msg: ServerMessage, excludeId?: string): void {
    const raw = JSON.stringify(msg);
    for (const c of this.clients.values()) {
      if (c.id !== excludeId && c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(raw);
      }
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }
}

const PORT = Number(process.env.PORT) || 3001;
const rooms = new Map<string, TdmRoom>();
let nextPlayerSeq = 1;

function getOrCreateRoom(roomId: string): TdmRoom {
  const cleanId = roomId.trim().slice(0, 24) || 'arena-1';
  let room = rooms.get(cleanId);
  if (!room) {
    room = new TdmRoom(cleanId);
    rooms.set(cleanId, room);
  }
  return room;
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url === '/health') {
    const roomSummary = Array.from(rooms.values()).map((r) => ({
      id: r.id,
      humans: r.sim.getHumanCount()
    }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, maxPlayersPerRoom: MAX_PLAYERS_PER_MATCH, rooms: roomSummary }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('WARVEX TDM WebSocket Server Running');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  const playerId = `p_${nextPlayerSeq++}`;
  let joinedRoom: TdmRoom | null = null;

  ws.on('message', (data) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(data)) as ClientMessage;
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'pong', t: msg.t } satisfies ServerMessage));
      }
      return;
    }

    if (msg.type === 'join' && !joinedRoom) {
      const room = getOrCreateRoom(msg.roomId || 'arena-1');
      const ok = room.addClient({ id: playerId, ws, roomId: room.id }, msg.name || 'Soldier', msg.preferredTeam);
      if (!ok) {
        ws.close(1008, 'Room full (16/16)');
        return;
      }
      joinedRoom = room;
      return;
    }

    if (!joinedRoom) return;

    if (msg.type === 'state') {
      joinedRoom.sim.updateHumanState(playerId, msg);
    } else if (msg.type === 'fire') {
      joinedRoom.sim.handleFire(playerId, msg.origin, msg.dir, msg.weapon, Date.now());
    } else if (msg.type === 'hit') {
      joinedRoom.sim.handleHit(
        playerId,
        msg.targetId,
        msg.weapon,
        msg.origin,
        msg.hitPoint,
        msg.headshot,
        Date.now()
      );
    } else if (msg.type === 'grenade') {
      joinedRoom.broadcast(
        {
          type: 'grenade_event',
          throwerId: playerId,
          grenadeType: msg.grenadeType,
          origin: msg.origin,
          velocity: msg.velocity
        },
        playerId
      );
      if (msg.grenadeType === 'frag') {
        joinedRoom.queueFrag(playerId, msg.origin, msg.velocity);
      }
    }
  });

  ws.on('close', () => {
    if (joinedRoom) {
      joinedRoom.removeClient(playerId);
      if (joinedRoom.clients.size === 0 && joinedRoom.id !== 'arena-1') {
        rooms.delete(joinedRoom.id);
      }
    }
  });
});

// Initialize default bridge arena room & run 20Hz simulation loop
getOrCreateRoom('arena-1');
setInterval(() => {
  for (const room of rooms.values()) {
    room.step();
  }
}, Math.round(1000 / SERVER_TICK_RATE));

server.listen(PORT, () => {
  console.log(`[WARVEX Server] Listening on http://0.0.0.0:${PORT} (ws://localhost:${PORT})`);
});
