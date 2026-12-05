/**
 * Tiny room relay for 3v3. Rooms hold at most 2 players. The server never runs
 * game logic: battles are deterministic, so clients only exchange placements.
 *
 * Works in two modes:
 *  - With Redis (REDIS_URL / KV_URL set, e.g. Upstash from the Vercel Marketplace):
 *    room membership and a message log live in Redis and messages fan out with
 *    pub/sub, so players connected to different function instances still meet.
 *  - Without Redis: in-memory (fine for local dev and single-instance hosting).
 */
import Redis from 'ioredis';

const ROOM_TTL = 60 * 60 * 3; // seconds
const MAX_LOG = 200;
const CODE_RE = /^[A-Z0-9]{4,8}$/;
const PID_RE = /^[a-zA-Z0-9_-]{6,40}$/;

function redisUrl() {
  return process.env.REDIS_URL || process.env.KV_URL || process.env.UPSTASH_REDIS_URL || '';
}

class MemoryStore {
  constructor() {
    this.rooms = new Map(); // code -> { members: [{pid,name}], log: [] }
    this.subs = new Set();
  }
  room(code) {
    let r = this.rooms.get(code);
    if (!r) {
      r = { members: [], log: [], touched: Date.now() };
      this.rooms.set(code, r);
    }
    r.touched = Date.now();
    return r;
  }
  async join(code, pid, name) {
    const r = this.room(code);
    const existing = r.members.find((m) => m.pid === pid);
    if (existing) {
      existing.name = name;
      return { ok: true, members: r.members, log: r.log };
    }
    if (r.members.length >= 2) return { ok: false, reason: 'full' };
    r.members.push({ pid, name });
    return { ok: true, members: r.members, log: r.log };
  }
  async append(code, entry) {
    const r = this.room(code);
    r.log.push(entry);
    if (r.log.length > MAX_LOG) r.log.shift();
  }
  async publish(code, payload) {
    for (const fn of this.subs) fn(code, payload);
  }
  onMessage(fn) {
    this.subs.add(fn);
  }
  sweep() {
    const now = Date.now();
    for (const [code, r] of this.rooms) if (now - r.touched > ROOM_TTL * 1000) this.rooms.delete(code);
  }
}

class RedisStore {
  constructor(url) {
    const opts = { maxRetriesPerRequest: 2, lazyConnect: false, tls: url.startsWith('rediss://') ? {} : undefined };
    this.pub = new Redis(url, opts);
    this.sub = new Redis(url, opts);
    this.handlers = new Set();
    this.sub.psubscribe('3v3:room:*').catch((e) => console.error('psubscribe failed', e));
    this.sub.on('pmessage', (_p, channel, msg) => {
      const code = channel.slice('3v3:room:'.length);
      let payload;
      try {
        payload = JSON.parse(msg);
      } catch {
        return;
      }
      for (const fn of this.handlers) fn(code, payload);
    });
  }
  async join(code, pid, name) {
    const key = `3v3:members:${code}`;
    // atomic join: allow existing pid, otherwise only if < 2 members
    const script = `
      local raw = redis.call('GET', KEYS[1])
      local members = raw and cjson.decode(raw) or {}
      for i, m in ipairs(members) do
        if m.pid == ARGV[1] then m.name = ARGV[2]; redis.call('SET', KEYS[1], cjson.encode(members), 'EX', ARGV[3]); return cjson.encode(members) end
      end
      if #members >= 2 then return 'FULL' end
      table.insert(members, { pid = ARGV[1], name = ARGV[2] })
      redis.call('SET', KEYS[1], cjson.encode(members), 'EX', ARGV[3])
      return cjson.encode(members)`;
    const res = await this.pub.eval(script, 1, key, pid, name, ROOM_TTL);
    if (res === 'FULL') return { ok: false, reason: 'full' };
    const log = (await this.pub.lrange(`3v3:log:${code}`, 0, -1)).map((s) => JSON.parse(s));
    return { ok: true, members: JSON.parse(res), log };
  }
  async append(code, entry) {
    const key = `3v3:log:${code}`;
    await this.pub.multi().rpush(key, JSON.stringify(entry)).ltrim(key, -MAX_LOG, -1).expire(key, ROOM_TTL).exec();
  }
  async publish(code, payload) {
    await this.pub.publish(`3v3:room:${code}`, JSON.stringify(payload));
  }
  onMessage(fn) {
    this.handlers.add(fn);
  }
  sweep() {}
}

let store = null;
function getStore() {
  if (store) return store;
  const url = redisUrl();
  store = url ? new RedisStore(url) : new MemoryStore();
  console.log(`[3v3 relay] using ${url ? 'Redis' : 'in-memory'} store`);
  return store;
}

/** Attach the relay to a ws WebSocketServer. */
export function attachRelay(wss) {
  const st = getStore();
  const local = new Map(); // code -> Set<socket>

  st.onMessage((code, payload) => {
    const set = local.get(code);
    if (!set) return;
    for (const ws of set) {
      if (payload.except && payload.except === ws.__pid) continue;
      if (ws.readyState === 1) ws.send(JSON.stringify(payload.msg));
    }
  });

  if (st.sweep) setInterval(() => st.sweep(), 60_000).unref?.();

  wss.on('connection', async (ws, req) => {
    const url = new URL(req.url || '/', 'http://x');
    const code = (url.searchParams.get('room') || '').toUpperCase();
    const pid = url.searchParams.get('pid') || '';
    const name = (url.searchParams.get('name') || 'Player').slice(0, 16).replace(/[<>]/g, '');
    if (!CODE_RE.test(code) || !PID_RE.test(pid)) {
      ws.send(JSON.stringify({ t: 'error', reason: 'bad-params' }));
      ws.close();
      return;
    }
    let joined;
    try {
      joined = await st.join(code, pid, name);
    } catch (e) {
      console.error(e);
      ws.send(JSON.stringify({ t: 'error', reason: 'server' }));
      ws.close();
      return;
    }
    if (!joined.ok) {
      ws.send(JSON.stringify({ t: 'error', reason: joined.reason }));
      ws.close();
      return;
    }
    ws.__pid = pid;
    if (!local.has(code)) local.set(code, new Set());
    local.get(code).add(ws);
    ws.send(JSON.stringify({ t: 'welcome', pid, members: joined.members, log: joined.log }));
    await st.publish(code, { except: pid, msg: { t: 'join', pid, name, members: joined.members } });

    let alive = true;
    ws.on('pong', () => (alive = true));
    const ping = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      try {
        ws.ping();
      } catch {}
    }, 15000);

    ws.on('message', async (raw) => {
      if (raw.length > 8192) return;
      let data;
      try {
        data = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (data && data.t === 'ping') return void ws.send('{"t":"pong"}');
      const entry = { from: pid, data, at: Date.now() };
      try {
        await st.append(code, entry);
        await st.publish(code, { except: pid, msg: { t: 'msg', ...entry } });
      } catch (e) {
        console.error(e);
      }
    });
    ws.on('close', async () => {
      clearInterval(ping);
      local.get(code)?.delete(ws);
      if (local.get(code)?.size === 0) local.delete(code);
      try {
        await st.publish(code, { except: pid, msg: { t: 'leave', pid } });
      } catch {}
    });
  });
}
