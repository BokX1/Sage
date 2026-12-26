// Talks to Discord directly: a REST client that respects rate limits, a gateway client that resumes,
// and a small cache of servers, roles and channels. Members are never cached.
import { log, pause } from './util.ts';

export const P = {
  Kick: 1n << 1n, Ban: 1n << 2n, Administrator: 1n << 3n, ManageChannels: 1n << 4n, ManageGuild: 1n << 5n,
  AddReactions: 1n << 6n, ViewAuditLog: 1n << 7n, ViewChannel: 1n << 10n, SendMessages: 1n << 11n, ManageMessages: 1n << 13n,
  MentionEveryone: 1n << 17n, Connect: 1n << 20n, MoveMembers: 1n << 24n, ManageNicknames: 1n << 27n, ManageRoles: 1n << 28n,
  ManageWebhooks: 1n << 29n, ManageExpressions: 1n << 30n, ManageThreads: 1n << 34n, PublicThreads: 1n << 35n,
  PrivateThreads: 1n << 36n, SendInThreads: 1n << 38n, Moderate: 1n << 40n,
} as const;

export const PERM_NAMES = new Map<bigint, string>([
  [P.Kick, 'Kick Members'], [P.Ban, 'Ban Members'], [P.Administrator, 'Administrator'], [P.ManageChannels, 'Manage Channels'],
  [P.ManageGuild, 'Manage Server'], [P.ManageMessages, 'Manage Messages'], [P.ManageNicknames, 'Manage Nicknames'],
  [P.ManageRoles, 'Manage Roles'], [P.ManageWebhooks, 'Manage Webhooks'], [P.Moderate, 'Time out members'],
  [P.MentionEveryone, 'Mention Everyone'], [P.ManageThreads, 'Manage Threads'], [P.MoveMembers, 'Move Members'],
  [P.ViewAuditLog, 'View Audit Log'], [P.ManageExpressions, 'Manage Expressions'],
]);

/** Permissions that let someone harm the server or its members. */
export const DANGEROUS =
  P.Kick | P.Ban | P.Administrator | P.ManageChannels | P.ManageGuild | P.ManageMessages | P.MentionEveryone |
  P.ManageNicknames | P.ManageRoles | P.ManageWebhooks | P.ManageExpressions | P.ManageThreads | P.MoveMembers | P.Moderate;

/** What Sage asks for when it is invited. Everything it needs, but never Administrator. */
export const INVITE = (Object.values(P).reduce((sum, bit) => sum | bit, 0n) & ~P.Administrator) | (1n << 14n) | (1n << 15n) | (1n << 16n) | (1n << 49n); // embeds, files, history, polls

export class DiscordError extends Error {
  readonly status: number;
  readonly code: number;
  constructor(status: number, code: number, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface FilePart {
  name: string;
  data: string | Uint8Array<ArrayBuffer>;
}

interface Bucket {
  tail: Promise<unknown>;
  waiting: number;
  left: number;
  reset: number;
}

export class Rest {
  private readonly buckets = new Map<string, Bucket>();
  private globalUntil = 0;
  private readonly token: string;
  private readonly base: string;
  constructor(token: string, base = 'https://discord.com/api/v10') {
    this.token = token;
    this.base = base;
  }

  get<T = any>(path: string) {
    return this.call<T>('GET', path);
  }

  /** Calls on the same route run one after another, which keeps order and stays inside its rate limit. */
  call<T = any>(method: string, path: string, body?: unknown, reason?: string, files?: FilePart[]): Promise<T> {
    const route = `${method} ${path.split('?')[0]!.replace(/(?<!^\/(?:channels|guilds|webhooks))\/\d{16,20}/g, '/:id')}`;
    let bucket = this.buckets.get(route);
    if (!bucket) this.buckets.set(route, (bucket = { tail: Promise.resolve(), waiting: 0, left: 1, reset: 0 }));
    const own = bucket;
    own.waiting++;
    const result = own.tail.then(() => this.send<T>(own, method, path, body, reason, files));
    own.tail = result
      .catch(() => {})
      .finally(() => {
        if (--own.waiting === 0 && (own.left > 0 || own.reset <= Date.now())) this.buckets.delete(route);
      });
    return result;
  }

  private async send<T>(bucket: Bucket, method: string, path: string, body: unknown, reason?: string, files?: FilePart[]): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const wait = Math.max(this.globalUntil, bucket.left > 0 ? 0 : bucket.reset) - Date.now();
      if (wait > 0) await pause(wait);

      const headers: Record<string, string> = { Authorization: `Bot ${this.token}`, 'User-Agent': 'DiscordBot (sage, 2)' };
      if (reason) headers['X-Audit-Log-Reason'] = encodeURIComponent(reason.slice(0, 400));
      let payload: string | FormData | undefined;
      if (files) {
        payload = new FormData();
        payload.append('payload_json', JSON.stringify(body ?? {}));
        files.forEach((file, i) => (payload as FormData).append(`files[${i}]`, new Blob([file.data]), file.name));
      } else if (body !== undefined) {
        payload = JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
      }

      let response: Response;
      try {
        response = await fetch(this.base + path, { method, headers, body: payload, signal: AbortSignal.timeout(20_000) });
      } catch (error) {
        // A lost POST may still have gone through, so it is never repeated.
        if (method === 'POST' || attempt >= 4) throw new DiscordError(0, 0, `Discord did not answer (${(error as Error).name})`);
        await pause(500 * 2 ** attempt);
        continue;
      }

      bucket.left = Number(response.headers.get('x-ratelimit-remaining') ?? 1);
      bucket.reset = Date.now() + Number(response.headers.get('x-ratelimit-reset-after') ?? 0) * 1000;
      if (response.ok) return (response.status === 204 ? undefined : await response.json()) as T;

      const problem = (await response.json().catch(() => ({}))) as { code?: number; message?: string; retry_after?: number };
      if (response.status === 429 && attempt < 6) {
        const until = Date.now() + (problem.retry_after ?? 1) * 1000 + 50;
        if (response.headers.get('x-ratelimit-global')) this.globalUntil = until;
        bucket.left = 0;
        bucket.reset = until;
        continue;
      }
      if (response.status >= 500 && method !== 'POST' && attempt < 4) {
        await pause(500 * 2 ** attempt);
        continue;
      }
      throw new DiscordError(response.status, problem.code ?? 0, problem.message ?? `Discord returned ${response.status}`);
    }
  }
}

const FATAL: Record<number, string> = {
  4004: 'Discord rejected DISCORD_TOKEN. Copy it again from the Bot page of the developer portal.',
  4010: 'Discord rejected the shard settings.',
  4011: 'This bot is in too many servers for one process.',
  4013: 'Discord rejected the requested intents.',
  4014: 'Turn on "Server Members Intent" and "Message Content Intent" on the Bot page of the developer portal, then restart Sage.',
};

export class Gateway {
  ready = false;
  private ws: WebSocket | undefined;
  private seq: number | null = null;
  private session: { id: string; url: string } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private acked = true;
  private failures = 0;
  private stopped = false;
  private readonly token: string;
  private readonly intents: number;
  private readonly url: string;
  private readonly onEvent: (type: string, data: any) => void;
  private readonly onFatal: (message: string) => void;

  constructor(
    token: string, intents: number, url: string,
    onEvent: (type: string, data: any) => void, onFatal: (message: string) => void,
  ) {
    this.token = token;
    this.intents = intents;
    this.url = url;
    this.onEvent = onEvent;
    this.onFatal = onFatal;
  }

  connect() {
    if (this.stopped) return;
    const ws = new WebSocket(`${this.session?.url ?? this.url}/?v=10&encoding=json`);
    this.ws = ws;
    this.acked = true;
    // If Discord accepts the connection but never says hello, try again.
    this.beatEvery(30_000, () => this.again(ws, 'no hello'));
    ws.onmessage = (event) => {
      if (ws === this.ws) this.receive(ws, JSON.parse(String(event.data)));
    };
    ws.onclose = (event) => {
      if (ws !== this.ws) return;
      const fatal = FATAL[event.code];
      if (fatal) {
        this.stop();
        this.onFatal(fatal);
        return;
      }
      if (event.code === 4007 || event.code === 4009) this.session = undefined;
      this.again(ws, `closed ${event.code}`);
    };
    ws.onerror = () => {}; // a close event always follows
  }

  private receive(ws: WebSocket, packet: { op: number; d: any; s: number | null; t: string }) {
    if (packet.s !== null && packet.s !== undefined) this.seq = packet.s;
    switch (packet.op) {
      case 0:
        if (packet.t === 'READY') this.session = { id: packet.d.session_id, url: packet.d.resume_gateway_url };
        if (packet.t === 'READY' || packet.t === 'RESUMED') {
          this.ready = true;
          this.failures = 0;
          log('info', packet.t === 'READY' ? 'connected to Discord' : 'reconnected to Discord, nothing missed');
        }
        this.onEvent(packet.t, packet.d);
        break;
      case 1:
        this.send(1, this.seq);
        break;
      case 7:
        this.again(ws, 'asked to reconnect', 0);
        break;
      case 9:
        if (!packet.d) this.session = undefined;
        this.again(ws, 'session ended', 1000 + Math.random() * 4000);
        break;
      case 10: {
        const every: number = packet.d.heartbeat_interval;
        this.beatEvery(every, () => {
          if (!this.acked) return this.again(ws, 'connection went quiet', 0);
          this.acked = false;
          this.send(1, this.seq);
        }, every * Math.random());
        if (this.session) this.send(6, { token: this.token, session_id: this.session.id, seq: this.seq });
        else
          this.send(2, {
            token: this.token, intents: this.intents, large_threshold: 50,
            properties: { os: 'linux', browser: 'sage', device: 'sage' },
          });
        break;
      }
      case 11:
        this.acked = true;
        break;
    }
  }

  private beatEvery(ms: number, beat: () => void, first = ms) {
    clearTimeout(this.timer);
    const tick = () => {
      this.timer = setTimeout(tick, ms);
      beat();
    };
    this.timer = setTimeout(tick, first);
  }

  send(op: number, d: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ op, d }));
  }

  /** Drops this connection and opens a new one, resuming the session when there is one. */
  private again(ws: WebSocket, why: string, delay = Math.min(60_000, 1000 * 2 ** this.failures) * (0.5 + Math.random() / 2)) {
    if (ws !== this.ws || this.stopped) return;
    this.ws = undefined;
    this.ready = false;
    this.failures++;
    clearTimeout(this.timer);
    log('warn', `Discord connection: ${why}; reconnecting`);
    try {
      ws.close(4900);
    } catch {}
    this.timer = setTimeout(() => this.connect(), delay);
  }

  stop() {
    this.stopped = true;
    this.ready = false;
    clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = undefined;
    ws?.close(1000);
  }
}

export interface Role {
  id: string;
  name: string;
  pos: number;
  perms: bigint;
  managed: boolean;
}
export interface Overwrite {
  id: string;
  type: 0 | 1;
  allow: string;
  deny: string;
}
export interface Channel {
  id: string;
  name: string;
  type: number;
  parent: string | null;
  pos: number;
  over: Overwrite[];
}
export interface Guild {
  id: string;
  name: string;
  owner: string;
  count: number;
  roles: Map<string, Role>;
  channels: Map<string, Channel>;
  /** Sage's own roles. */
  mine: string[];
  /** Who is in which voice channel. */
  voice: Map<string, string>;
}
export interface Member {
  id: string;
  name: string;
  nick: string | null;
  bot: boolean;
  roles: string[];
  joined: number;
  until: number;
}

export const TEXT = [0, 5];
export const THREADS = [10, 11, 12];

const toRole = (r: any): Role => ({ id: r.id, name: r.name, pos: r.position, perms: BigInt(r.permissions), managed: !!r.managed });
const toChannel = (c: any): Channel => ({
  id: c.id, name: c.name ?? '', type: c.type, parent: c.parent_id ?? null, pos: c.position ?? 0,
  over: (c.permission_overwrites ?? []).map((o: any) => ({ id: o.id, type: Number(o.type), allow: o.allow, deny: o.deny })),
});
export const toMember = (m: any, user = m.user): Member => ({
  id: user.id, name: user.global_name ?? user.username, nick: m.nick ?? null, bot: !!user.bot, roles: m.roles ?? [],
  joined: Date.parse(m.joined_at ?? '') || 0, until: Date.parse(m.communication_disabled_until ?? '') || 0,
});

/** Keeps only what Sage needs from each server. */
export class Cache {
  readonly guilds = new Map<string, Guild>();
  me = '';

  apply(type: string, d: any) {
    if (type === 'READY') {
      this.me = d.user.id;
      return;
    }
    if (type === 'GUILD_CREATE') {
      if (d.unavailable) return;
      const own = d.members?.find((m: any) => m.user?.id === this.me);
      this.guilds.set(d.id, {
        id: d.id, name: d.name, owner: d.owner_id, count: d.member_count ?? 0,
        roles: new Map(d.roles.map((r: any) => [r.id, toRole(r)])),
        channels: new Map([...d.channels, ...(d.threads ?? [])].map((c: any) => [c.id, toChannel(c)])),
        mine: own?.roles ?? [],
        voice: new Map((d.voice_states ?? []).map((v: any) => [v.user_id, v.channel_id])),
      });
      return;
    }
    if (type === 'GUILD_DELETE') {
      if (!d.unavailable) this.guilds.delete(d.id);
      return;
    }
    const g = this.guilds.get(type === 'GUILD_UPDATE' ? d.id : d.guild_id);
    if (!g) return;
    switch (type) {
      case 'GUILD_UPDATE':
        g.name = d.name;
        g.owner = d.owner_id;
        break;
      case 'GUILD_ROLE_CREATE':
      case 'GUILD_ROLE_UPDATE':
        g.roles.set(d.role.id, toRole(d.role));
        break;
      case 'GUILD_ROLE_DELETE':
        g.roles.delete(d.role_id);
        break;
      case 'CHANNEL_CREATE':
      case 'CHANNEL_UPDATE':
      case 'THREAD_CREATE':
      case 'THREAD_UPDATE':
        if (d.thread_metadata?.archived) g.channels.delete(d.id);
        else g.channels.set(d.id, toChannel(d));
        break;
      case 'CHANNEL_DELETE':
      case 'THREAD_DELETE':
        g.channels.delete(d.id);
        break;
      case 'GUILD_MEMBER_ADD':
        g.count++;
        break;
      case 'GUILD_MEMBER_REMOVE':
        g.count--;
        g.voice.delete(d.user.id);
        break;
      case 'GUILD_MEMBER_UPDATE':
        if (d.user.id === this.me) g.mine = d.roles;
        break;
      case 'VOICE_STATE_UPDATE':
        if (d.channel_id) g.voice.set(d.user_id, d.channel_id);
        else g.voice.delete(d.user_id);
        break;
    }
  }
}

/** Server-wide permissions. The owner and administrators have all of them. */
export function permsOf(g: Guild, user: string, roles: string[]): bigint {
  let perms = g.roles.get(g.id)?.perms ?? 0n;
  for (const id of roles) perms |= g.roles.get(id)?.perms ?? 0n;
  return user === g.owner || perms & P.Administrator ? ~0n : perms;
}

/** What someone can do in one channel, after its own overrides. */
export function permsIn(g: Guild, channel: Channel, user: string, roles: string[]): bigint {
  let perms = permsOf(g, user, roles);
  if (perms === ~0n) return perms;
  const source = THREADS.includes(channel.type) ? (g.channels.get(channel.parent ?? '') ?? channel) : channel;
  const apply = (list: Overwrite[]) => {
    let allow = 0n;
    let deny = 0n;
    for (const o of list) {
      allow |= BigInt(o.allow);
      deny |= BigInt(o.deny);
    }
    perms = (perms & ~deny) | allow;
  };
  apply(source.over.filter((o) => o.id === g.id));
  apply(source.over.filter((o) => o.type === 0 && o.id !== g.id && roles.includes(o.id)));
  apply(source.over.filter((o) => o.type === 1 && o.id === user));
  return perms;
}

/** The position of someone's highest role. The owner is above everyone. */
export const rank = (g: Guild, user: string, roles: string[]) =>
  user === g.owner ? Infinity : Math.max(0, ...roles.map((id) => g.roles.get(id)?.pos ?? 0));
