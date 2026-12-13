import { KillFeedEntry, NetPlayerState, TeamId } from '@browser-tdm/shared';
import { MatchMode, SnapshotPayload } from '../net/MatchSession';

export interface DeployRequest {
  mode: MatchMode;
  name: string;
  wsUrl: string;
  roomId: string;
  preferredTeam?: TeamId;
}

/**
 * Manages the PUBG-style pre-match deploy lobby, top TDM score bar,
 * HP bar, damage vignette, hitmarker, kill feed, Tab scoreboard, respawn overlay & match-end screen.
 */
export class MatchHUD {
  private readonly lobbyEl = document.getElementById('lobby-modal');
  private readonly lobbyStatusEl = document.getElementById('lobby-status');
  private readonly scoreBarEl = document.getElementById('tdm-scorebar');
  private readonly killFeedEl = document.getElementById('kill-feed');
  private readonly hpBarEl = document.getElementById('hp-hud');
  private readonly hitmarkerEl = document.getElementById('hitmarker');
  private readonly elimBannerEl = document.getElementById('elim-banner');
  private readonly damageFlashEl = document.getElementById('damage-flash');
  private readonly respawnOverlayEl = document.getElementById('respawn-overlay');
  private readonly matchEndEl = document.getElementById('match-end-overlay');
  private readonly scoreboardEl = document.getElementById('scoreboard-modal');

  private hitmarkerTimer = 0;
  private elimTimer = 0;
  private damageFlashAlpha = 0;
  private respawnEndsAt = 0;
  private tabHeld = false;
  private latestSnapshot: SnapshotPayload | null = null;
  private localTeam: TeamId = 'alpha';
  private localPlayerId = '';
  private scoreLimit = 40;
  private readonly killItems: Array<{ el: HTMLElement; expiresAt: number }> = [];

  constructor(private readonly onDeploy: (req: DeployRequest) => void) {
    this.setupLobby();
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  private setupLobby(): void {
    const modeSelect = document.getElementById('lobby-mode') as HTMLSelectElement | null;
    const onlineFields = document.getElementById('online-fields');
    const wsInput = document.getElementById('lobby-ws') as HTMLInputElement | null;
    const nameInput = document.getElementById('lobby-name') as HTMLInputElement | null;
    const roomInput = document.getElementById('lobby-room') as HTMLInputElement | null;
    const teamSelect = document.getElementById('lobby-team') as HTMLSelectElement | null;
    const deployBtn = document.getElementById('btn-deploy');

    const queryWs = new URLSearchParams(window.location.search).get('ws');
    const defaultWs =
      queryWs ||
      (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WS_URL ||
      `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.hostname || 'localhost'}:3001`;
    if (wsInput) wsInput.value = defaultWs;
    if (modeSelect && queryWs) modeSelect.value = 'online';

    const syncFields = () => {
      if (onlineFields && modeSelect) {
        onlineFields.style.display = modeSelect.value === 'online' ? 'grid' : 'none';
      }
    };
    modeSelect?.addEventListener('change', syncFields);
    syncFields();

    document.querySelectorAll<HTMLButtonElement>('.room-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        if (roomInput && chip.dataset.room) {
          roomInput.value = chip.dataset.room;
        }
      });
    });

    deployBtn?.addEventListener('click', () => {
      const mode = (modeSelect?.value as MatchMode) || 'offline';
      const name = (nameInput?.value || 'Soldier').trim() || 'Soldier';
      const wsUrl = (wsInput?.value || defaultWs).trim();
      const roomId = (roomInput?.value || 'arena-1').trim() || 'arena-1';
      const rawTeam = teamSelect?.value || 'auto';
      const preferredTeam = rawTeam === 'alpha' || rawTeam === 'bravo' ? rawTeam : undefined;
      this.onDeploy({ mode, name, wsUrl, roomId, preferredTeam });
    });

    // Open lobby initially on page load
    if (this.lobbyEl) this.lobbyEl.style.display = 'flex';
  }

  public setLobbyVisible(visible: boolean): void {
    if (this.lobbyEl) {
      this.lobbyEl.style.display = visible ? 'flex' : 'none';
    }
  }

  public setStatus(text: string, isError = false): void {
    if (!this.lobbyStatusEl) return;
    this.lobbyStatusEl.textContent = text;
    this.lobbyStatusEl.style.color = isError ? '#f87171' : '#38bdf8';
  }

  public onWelcome(playerId: string, team: TeamId, scoreLimit: number): void {
    this.localPlayerId = playerId;
    this.localTeam = team;
    this.scoreLimit = scoreLimit;
    this.setLobbyVisible(false);
    this.updateHp(100);
  }

  public updateSnapshot(snap: SnapshotPayload): void {
    this.latestSnapshot = snap;

    if (this.scoreBarEl) {
      const mins = Math.floor(snap.timeRemainingSec / 60);
      const secs = String(snap.timeRemainingSec % 60).padStart(2, '0');
      this.scoreBarEl.innerHTML = `
        <div class="team-score alpha">ALPHA <span>${snap.scores.alpha}</span></div>
        <div class="match-clock">${mins}:${secs} <small>/ ${this.scoreLimit}</small></div>
        <div class="team-score bravo"><span>${snap.scores.bravo}</span> BRAVO</div>
      `;
    }

    const me = snap.players.find((p) => p.id === this.localPlayerId);
    if (me) {
      this.updateHp(me.hp);
    }

    if (this.matchEndEl) {
      if (snap.matchState === 'ended') {
        const won = snap.winner === this.localTeam;
        const label = snap.winner === 'draw' ? 'DRAW MATCH' : won ? 'VICTORY!' : 'DEFEAT';
        this.matchEndEl.style.display = 'flex';
        this.matchEndEl.innerHTML = `
          <div class="end-card">
            <h2 class="${won ? 'win' : 'lose'}">${label}</h2>
            <p>ALPHA ${snap.scores.alpha} — ${snap.scores.bravo} BRAVO</p>
            <span>Next match starting shortly...</span>
          </div>
        `;
      } else {
        this.matchEndEl.style.display = 'none';
      }
    }

    if (this.tabHeld) {
      this.renderScoreboard(snap.players);
    }
  }

  public updateHp(hp: number): void {
    if (!this.hpBarEl) return;
    const pct = Math.max(0, Math.min(100, hp));
    const fillClass = pct > 55 ? 'high' : pct > 25 ? 'mid' : 'low';
    this.hpBarEl.innerHTML = `
      <div class="hp-row"><span>HP</span><strong>${Math.round(pct)} / 100</strong></div>
      <div class="hp-track"><div class="hp-fill ${fillClass}" style="width:${pct}%"></div></div>
    `;
  }

  public showHitmarker(headshot: boolean, killed: boolean, targetName?: string): void {
    this.hitmarkerTimer = 0.16;
    if (this.hitmarkerEl) {
      this.hitmarkerEl.style.display = 'block';
      this.hitmarkerEl.className = headshot ? 'headshot' : 'body';
    }
    if (killed && this.elimBannerEl) {
      this.elimTimer = 1.9;
      this.elimBannerEl.style.display = 'block';
      this.elimBannerEl.textContent = headshot
        ? `HEADSHOT ELIMINATION${targetName ? `: ${targetName}` : ''} (+100)`
        : `ELIMINATED${targetName ? ` ${targetName}` : ''} (+100)`;
    }
  }

  public showDamageTaken(hp: number): void {
    this.damageFlashAlpha = 0.65;
    this.updateHp(hp);
    if (hp <= 0) {
      this.respawnEndsAt = performance.now() + 4000;
    }
  }

  public clearRespawn(): void {
    this.respawnEndsAt = 0;
    if (this.respawnOverlayEl) this.respawnOverlayEl.style.display = 'none';
  }

  public addKillFeed(entry: KillFeedEntry): void {
    if (!this.killFeedEl) return;
    const item = document.createElement('div');
    item.className = 'kill-item';
    const kCls = entry.killerTeam === 'alpha' ? 't-alpha' : 't-bravo';
    const vCls = entry.victimTeam === 'alpha' ? 't-alpha' : 't-bravo';
    const wLabel = entry.weapon === 'frag' ? 'FRAG' : entry.weapon.toUpperCase();
    const hsBadge = entry.headshot ? ' <span class="hs-tag">HS</span>' : '';
    item.innerHTML = `<span class="${kCls}">${entry.killerName}</span> <span class="w-tag">[${wLabel}]${hsBadge}</span> <span class="${vCls}">${entry.victimName}</span>`;
    this.killFeedEl.prepend(item);
    this.killItems.push({ el: item, expiresAt: performance.now() + 5500 });

    while (this.killItems.length > 6) {
      const oldest = this.killItems.shift();
      oldest?.el.remove();
    }
  }

  public tick(dt: number): void {
    const now = performance.now();

    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= dt;
      if (this.hitmarkerTimer <= 0 && this.hitmarkerEl) {
        this.hitmarkerEl.style.display = 'none';
      }
    }

    if (this.elimTimer > 0) {
      this.elimTimer -= dt;
      if (this.elimTimer <= 0 && this.elimBannerEl) {
        this.elimBannerEl.style.display = 'none';
      }
    }

    if (this.damageFlashAlpha > 0 && this.damageFlashEl) {
      this.damageFlashAlpha = Math.max(0, this.damageFlashAlpha - dt * 1.4);
      this.damageFlashEl.style.opacity = String(this.damageFlashAlpha);
    }

    if (this.respawnOverlayEl) {
      if (this.respawnEndsAt > now) {
        const sec = Math.ceil((this.respawnEndsAt - now) / 1000);
        this.respawnOverlayEl.style.display = 'flex';
        this.respawnOverlayEl.innerHTML = `<div class="respawn-card"><h3>ELIMINATED</h3><p>Redeploying in <strong>${sec}s</strong>...</p></div>`;
      } else {
        this.respawnOverlayEl.style.display = 'none';
      }
    }

    for (let i = this.killItems.length - 1; i >= 0; i--) {
      if (now >= this.killItems[i].expiresAt) {
        this.killItems[i].el.remove();
        this.killItems.splice(i, 1);
      }
    }
  }

  private renderScoreboard(players: NetPlayerState[]): void {
    if (!this.scoreboardEl) return;
    const renderTeam = (team: TeamId) => {
      const rows = players
        .filter((p) => p.team === team)
        .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
        .map(
          (p) => `
          <tr class="${p.id === this.localPlayerId ? 'me' : ''}">
            <td>${p.name} ${p.isBot ? '<small>[BOT]</small>' : ''}</td>
            <td>${p.kills}</td>
            <td>${p.deaths}</td>
          </tr>`
        )
        .join('');
      return `
        <div class="sb-col">
          <h4 class="${team === 'alpha' ? 't-alpha' : 't-bravo'}">${team.toUpperCase()} SQUAD</h4>
          <table><thead><tr><th>Player</th><th>K</th><th>D</th></tr></thead><tbody>${rows}</tbody></table>
        </div>`;
    };

    this.scoreboardEl.innerHTML = `<div class="sb-card">${renderTeam('alpha')}${renderTeam('bravo')}</div>`;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Tab') {
      e.preventDefault();
      this.tabHeld = true;
      if (this.scoreboardEl) {
        this.scoreboardEl.style.display = 'flex';
        if (this.latestSnapshot) this.renderScoreboard(this.latestSnapshot.players);
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Tab') {
      this.tabHeld = false;
      if (this.scoreboardEl) this.scoreboardEl.style.display = 'none';
    }
  };

  public toggleScoreboard(): void {
    this.tabHeld = !this.tabHeld;
    if (this.scoreboardEl) {
      this.scoreboardEl.style.display = this.tabHeld ? 'flex' : 'none';
      if (this.tabHeld && this.latestSnapshot) {
        this.renderScoreboard(this.latestSnapshot.players);
      }
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }
}
