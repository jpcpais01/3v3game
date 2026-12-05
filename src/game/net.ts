/**
 * Client side of the room relay. Reconnects automatically (Vercel closes
 * function WebSockets at their max duration) and replays the room log so a
 * reconnecting player catches up on anything they missed.
 */
export interface Member {
  pid: string;
  name: string;
}

export type NetMsg =
  | { t: 'hello'; name: string; v: number }
  | { t: 'lock'; round: number; team: { hero: string; col: number; row: number }[] }
  | { t: 'result'; round: number; hash: number; winner: number }
  | { t: 'next'; round: number }
  | { t: 'rematch'; match: number }
  | { t: 'bye' };

export interface NetEvents {
  onWelcome?(members: Member[], log: { from: string; data: NetMsg }[]): void;
  onJoin?(m: Member, members: Member[]): void;
  onLeave?(pid: string): void;
  onMsg?(from: string, data: NetMsg): void;
  onStatus?(s: 'connecting' | 'online' | 'offline' | 'full' | 'error'): void;
}

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newRoomCode(): string {
  let s = '';
  const r = crypto.getRandomValues(new Uint8Array(5));
  for (const b of r) s += ALPHABET[b % ALPHABET.length];
  return s;
}

export function playerId(): string {
  let id = sessionStorage.getItem('3v3.pid');
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
    sessionStorage.setItem('3v3.pid', id);
  }
  return id;
}

export class Net {
  ws: WebSocket | null = null;
  pid = playerId();
  members: Member[] = [];
  private closed = false;
  private retry = 600;
  private queue: NetMsg[] = [];
  private seen = new Set<string>();
  private pingTimer = 0;

  constructor(
    public room: string,
    public name: string,
    private ev: NetEvents,
  ) {
    this.connect();
  }

  private url() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const base = (import.meta.env.VITE_RELAY_URL as string | undefined) || `${proto}://${location.host}/api/ws`;
    return `${base}?room=${encodeURIComponent(this.room)}&pid=${encodeURIComponent(this.pid)}&name=${encodeURIComponent(this.name)}`;
  }

  private connect() {
    if (this.closed) return;
    this.ev.onStatus?.('connecting');
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 600;
      this.ev.onStatus?.('online');
      for (const m of this.queue.splice(0)) ws.send(JSON.stringify(m));
      clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => ws.readyState === 1 && ws.send('{"t":"ping"}'), 20000);
    };
    ws.onmessage = (e) => {
      let m: { t: string; [k: string]: unknown };
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      switch (m.t) {
        case 'welcome': {
          this.members = m.members as Member[];
          const log = (m.log as { from: string; data: NetMsg; at: number }[]).filter((x) => x.from !== this.pid);
          const fresh = log.filter((x) => {
            const k = `${x.from}:${x.at}`;
            if (this.seen.has(k)) return false;
            this.seen.add(k);
            return true;
          });
          this.ev.onWelcome?.(this.members, fresh);
          break;
        }
        case 'join':
          this.members = m.members as Member[];
          this.ev.onJoin?.({ pid: m.pid as string, name: m.name as string }, this.members);
          break;
        case 'leave':
          this.ev.onLeave?.(m.pid as string);
          break;
        case 'msg': {
          const k = `${m.from}:${m.at}`;
          if (this.seen.has(k)) break;
          this.seen.add(k);
          this.ev.onMsg?.(m.from as string, m.data as NetMsg);
          break;
        }
        case 'error':
          this.closed = m.reason === 'full' || m.reason === 'bad-params';
          this.ev.onStatus?.(m.reason === 'full' ? 'full' : 'error');
          break;
      }
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      if (this.closed) return;
      this.ev.onStatus?.('offline');
      setTimeout(() => this.connect(), this.retry);
      this.retry = Math.min(5000, this.retry * 1.6);
    };
    ws.onerror = () => ws.close();
  }

  send(m: NetMsg) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
    else this.queue.push(m);
  }

  /** Host = first member in the room (plays canonical team 0). */
  get isHost() {
    return this.members.length === 0 || this.members[0].pid === this.pid;
  }

  opponent(): Member | undefined {
    return this.members.find((m) => m.pid !== this.pid);
  }

  close() {
    this.closed = true;
    try {
      this.send({ t: 'bye' });
    } catch {}
    this.ws?.close();
  }
}
