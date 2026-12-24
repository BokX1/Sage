// A small Discord and AI service that runs on this computer, so tests exercise the real network code.
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { P } from '../src/discord.ts';
import type { Env } from '../src/sage.ts';
import { start } from '../src/start.ts';

export const GUILD = '100000000000000001';
export const BOT = '100000000000000009';
export const ID = {
  owner: '200000000000000001', admin: '200000000000000002', mod: '200000000000000003', mod2: '200000000000000004',
  ann: '300000000000000001', bob: '300000000000000002', cat: '300000000000000003', dan: '300000000000000004',
  general: '400000000000000001', trading: '400000000000000002', staff: '400000000000000003', log: '400000000000000004', admins: '400000000000000005', voice: '400000000000000006',
  rAdmin: '500000000000000001', rMod: '500000000000000002', rTrusted: '500000000000000003', rBot: '500000000000000004', rTop: '500000000000000005',
};

export interface Call {
  method: string;
  path: string;
  body: any;
  reason?: string;
}

const bits = (...list: bigint[]) => String(list.reduce((a, b) => a | b, 0n));
const BASE = bits(P.ViewChannel, P.SendMessages, P.AddReactions, P.Connect);
const MOD = bits(P.Moderate, P.Kick, P.Ban, P.ManageMessages, P.ManageChannels, P.ManageRoles, P.ManageNicknames);

let counter = 900000000000000000n;
export const nextId = () => String(++counter);
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Fake {
  calls: Call[] = [];
  aiCalls: { path: string; body: any; headers: Record<string, any> }[] = [];
  /** Tests replace these to script what the AI says. A list is the output of an Open Responses service; anything else is sent as it is. */
  respond: (body: any) => any = () => [];
  decide: (body: any) => Record<string, number> = () => ({});
  harm: (text: string) => Record<string, number> = () => ({});
  aiStatus: number | ((path: string, body: any) => number) = 200;
  aiError = 'scripted failure';
  /** Return something to answer a Discord call differently. */
  intercept: (c: Call) => { status: number; body?: any; headers?: Record<string, string> } | undefined = () => undefined;
  roles = [
    { id: GUILD, name: '@everyone', position: 0, permissions: BASE },
    { id: ID.rTrusted, name: 'Trusted', position: 1, permissions: '0' },
    { id: ID.rMod, name: 'Moderator', position: 5, permissions: MOD },
    { id: ID.rAdmin, name: 'Admin', position: 6, permissions: bits(P.ManageGuild, BigInt(MOD)) },
    { id: ID.rBot, name: 'Sage', position: 8, permissions: bits(P.Administrator), managed: true },
    { id: ID.rTop, name: 'Top', position: 9, permissions: '0' },
  ] as any[];
  channels = [
    { id: ID.general, name: 'general', type: 0, position: 0 }, { id: ID.trading, name: 'trading', type: 0, position: 1 },
    { id: ID.staff, name: 'staff', type: 0, position: 2, permission_overwrites: [{ id: GUILD, type: 0, allow: '0', deny: String(P.ViewChannel | P.SendMessages) }] },
    { id: ID.log, name: 'log', type: 0, position: 3, permission_overwrites: [{ id: GUILD, type: 0, allow: '0', deny: String(P.SendMessages) }] },
    { id: ID.admins, name: 'admins', type: 0, position: 4, permission_overwrites: [{ id: GUILD, type: 0, allow: '0', deny: String(P.SendMessages) }] },
    { id: ID.voice, name: 'Join to create', type: 2, position: 5 },
  ] as any[];
  members = new Map<string, any>();
  bans = new Set<string>();
  messages = new Map<string, any>();
  automod: any[] = [];
  private seq = 0;
  sockets = new Set<Duplex>();
  identifies = 0;
  resumes = 0;
  url = '';
  private readonly server = createServer((req, res) => void this.answer(req, res));

  constructor() {
    const add = (id: string, name: string, roles: string[], bot = false) =>
      this.members.set(id, { user: { id, username: name, global_name: name, bot, avatar: 'x' }, nick: null, roles, joined_at: '2024-01-01T00:00:00Z' });
    add(BOT, 'Sage', [ID.rBot], true);
    add(ID.owner, 'olive', []);
    add(ID.admin, 'adam', [ID.rAdmin]);
    add(ID.mod, 'mona', [ID.rMod]);
    add(ID.mod2, 'milo', [ID.rMod]);
    for (const n of ['ann', 'bob', 'cat', 'dan'] as const) add(ID[n], n, []);
    this.server.on('upgrade', (req, socket) => this.upgrade(req, socket));
  }

  async listen() {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  close() {
    for (const s of this.sockets) s.destroy();
    this.server.closeAllConnections();
    this.server.close();
  }

  // --- Gateway ---
  private upgrade(req: IncomingMessage, socket: Duplex) {
    const key = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
    this.sockets.add(socket);
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 6) {
        let size = buffer[1]! & 127;
        let at = 2;
        if (size === 126) { size = buffer.readUInt16BE(2); at = 4; }
        if (buffer.length < at + 4 + size) return;
        const mask = buffer.subarray(at, at + 4);
        const data = Buffer.from(buffer.subarray(at + 4, at + 4 + size)).map((b, i) => b ^ mask[i % 4]!);
        const op = buffer[0]! & 15;
        buffer = buffer.subarray(at + 4 + size);
        if (op === 8) { this.sockets.delete(socket); socket.end(); return; }
        if (op === 1) this.fromSage(socket, JSON.parse(Buffer.from(data).toString()));
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => this.sockets.delete(socket));
    this.push(socket, { op: 10, d: { heartbeat_interval: 40_000 } });
  }
  push(socket: Duplex, packet: any) {
    const data = Buffer.from(JSON.stringify(packet));
    const head = data.length < 126 ? Buffer.from([129, data.length]) : data.length < 65536 ? Buffer.from([129, 126, data.length >> 8, data.length & 255]) : Buffer.alloc(10);
    if (head.length === 10) { head[0] = 129; head[1] = 127; head.writeBigUInt64BE(BigInt(data.length), 2); }
    socket.write(Buffer.concat([head, data]));
  }
  emit(t: string, d: any) {
    for (const s of this.sockets) this.push(s, { op: 0, t, d, s: ++this.seq });
  }
  private fromSage(socket: Duplex, packet: any) {
    if (packet.op === 1) this.push(socket, { op: 11 });
    if (packet.op === 6) {
      this.resumes++;
      this.push(socket, { op: 0, t: 'RESUMED', d: {}, s: ++this.seq });
    }
    if (packet.op === 2) {
      this.identifies++;
      this.push(socket, { op: 0, t: 'READY', s: ++this.seq, d: { user: { id: BOT }, application: { id: BOT }, session_id: 'abc', resume_gateway_url: this.url.replace('http', 'ws'), guilds: [] } });
      this.push(socket, { op: 0, t: 'GUILD_CREATE', s: ++this.seq, d: this.guild() });
    }
  }
  guild() {
    return { id: GUILD, name: 'Test Server', owner_id: ID.owner, member_count: this.members.size, roles: this.roles, channels: this.channels, threads: [], voice_states: [], members: [this.members.get(BOT)] };
  }

  // --- REST ---
  private async answer(req: IncomingMessage, res: any) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString();
    let body: any;
    if (req.headers['content-type']?.startsWith('multipart')) body = { ...JSON.parse(/name="payload_json"\r\n\r\n([^\r]*)/.exec(raw)![1]!), upload: raw };
    else body = raw ? JSON.parse(raw) : undefined;
    const reply = (status: number, value?: any, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(value === undefined ? '' : JSON.stringify(value));
    };
    const path = req.url!;
    if (/\/(responses|v1\/messages|systemone|moderations|decisions)$/.test(path)) {
      this.aiCalls.push({ path, body, headers: req.headers });
      const status = typeof this.aiStatus === 'number' ? this.aiStatus : this.aiStatus(path, body);
      if (status !== 200) return reply(status, { error: this.aiError });
      const usage = { input_tokens: 500, output_tokens: 50 };
      if (/(responses|messages)$/.test(path)) {
        const output = await this.respond(body);
        return reply(200, Array.isArray(output) ? { output, status: 'completed', usage } : { usage, ...output });
      }
      if (path.endsWith('moderations')) return reply(200, { results: [{ category_scores: this.harm(body.input) }] });
      if (Array.isArray(body.questions)) return reply(200, { answers: Object.entries(this.decide(body)).map(([name, probability]) => ({ type: 'predicate', name, probability })), usage });
      return reply(200, { answers: Object.fromEntries(Object.entries(this.decide(body)).map(([k, v]) => [k, { type: 'noul', noul: v }])), usage });
    }
    const call: Call = { method: req.method!, path, body, reason: decodeURIComponent(String(req.headers['x-audit-log-reason'] ?? '')) };
    this.calls.push(call);
    const special = this.intercept(call);
    if (special) return reply(special.status, special.body ?? {}, special.headers);
    const [status, value] = this.route(call);
    reply(status, value);
  }

  private route({ method, path, body }: Call): [number, any?] {
    const [clean] = path.split('?');
    const part = clean!.split('/').slice(1);
    if (clean === '/gateway/bot') return [200, { url: this.url.replace('http', 'ws') }];
    if (part[0] === 'interactions' || part[0] === 'applications' || part[0] === 'webhooks') return [method === 'POST' && part[0] === 'interactions' ? 204 : 200, part[0] === 'interactions' ? undefined : {}];
    if (clean === '/users/@me/channels') return [200, { id: `dm-${body.recipient_id}` }];
    if (part[0] === 'channels') {
      const channel = this.channels.find((c) => c.id === part[1]);
      if (part[2] === 'messages' && part[3] === 'bulk-delete') return [204];
      if (part[2] === 'messages' && method === 'GET' && !part[3]) return [200, [...this.messages.values()].filter((m) => m.channel_id === part[1]).reverse()];
      if (part[2] === 'messages' && method === 'GET') return this.messages.has(part[3]!) ? [200, this.messages.get(part[3]!)] : [404, { code: 10008 }];
      if (part[2] === 'messages' && method === 'DELETE') return [204];
      if (part[2] === 'messages' && !part[4]) return [200, { id: part[3] ?? nextId(), channel_id: part[1], ...body }];
      if (part[2] === 'threads') return [200, { id: nextId(), ...body }];
      if (part[2]) return [204];
      if (method === 'GET') return [200, channel];
      if (method === 'DELETE') {
        this.channels = this.channels.filter((c) => c.id !== part[1]);
        if (channel) this.emit('CHANNEL_DELETE', { ...channel, guild_id: GUILD });
        return [200, channel ?? {}];
      }
      if (channel) {
        Object.assign(channel, body);
        this.emit('CHANNEL_UPDATE', { ...channel, guild_id: GUILD });
      }
      return [200, channel ?? {}];
    }
    if (part[0] !== 'guilds') return [404, { message: 'no route' }];
    const [, , what, id, more, roleId] = part;
    if (what === 'members' && id === 'search') return [200, [...this.members.values()].filter((m) => m.user.username.startsWith(new URLSearchParams(path.split('?')[1]).get('query')!))];
    if (what === 'members') {
      const member = this.members.get(id!);
      if (!member) return [404, { code: 10007, message: 'Unknown Member' }];
      if (method === 'GET') return [200, member];
      if (method === 'DELETE' && !more) return this.members.delete(id!), [204];
      if (more === 'roles') member.roles = method === 'PUT' ? [...new Set([...member.roles, roleId])] : member.roles.filter((r: string) => r !== roleId);
      else Object.assign(member, body);
      this.emit('GUILD_MEMBER_UPDATE', { guild_id: GUILD, ...member });
      return [more ? 204 : 200, more ? undefined : member];
    }
    if (what === 'bans') {
      if (method === 'PUT') this.bans.add(id!);
      else if (!this.bans.delete(id!)) return [404, { code: 10026, message: 'Unknown Ban' }];
      return [204];
    }
    if (what === 'bulk-ban') return body.user_ids.forEach((u: string) => this.bans.add(u)), [200, { banned_users: body.user_ids, failed_users: [] }];
    if (what === 'channels' && method === 'GET') return [200, this.channels];
    if (what === 'roles' && method === 'GET') return [200, this.roles];
    if (what === 'channels' || what === 'roles') {
      const made = { id: nextId(), position: 1, permissions: '0', ...body };
      (what === 'roles' ? this.roles : this.channels).push(made);
      this.emit(what === 'roles' ? 'GUILD_ROLE_CREATE' : 'CHANNEL_CREATE', what === 'roles' ? { guild_id: GUILD, role: made } : { ...made, guild_id: GUILD });
      return [200, made];
    }
    if (what === 'auto-moderation') {
      if (method === 'GET') return [200, this.automod];
      if (method === 'POST') return this.automod.push({ id: nextId(), ...body }), [200, this.automod.at(-1)];
      if (method === 'DELETE') this.automod = this.automod.filter((r) => r.id !== part[4]);
      return [method === 'DELETE' ? 204 : 200, method === 'DELETE' ? undefined : {}];
    }
    if (what === 'invites') return [200, []];
    return [200, {}];
  }

  // --- What people do ---
  /** Posts a message as someone and returns it. */
  say(user: string, channel: string, content: string, extra: any = {}) {
    const m = this.members.get(user)!;
    const message = {
      id: nextId(), channel_id: channel, guild_id: GUILD, author: m.user, member: { ...m, user: undefined }, content, type: 0,
      mentions: [...content.matchAll(/<@(\d+)>/g)].map(([, id]) => this.members.get(id!)?.user).filter(Boolean),
      attachments: [], embeds: [], timestamp: new Date().toISOString(), ...extra,
    };
    this.messages.set(message.id, message);
    this.emit('MESSAGE_CREATE', message);
    return message;
  }
  private async interact(user: string, type: number, data: any, extra: any = {}): Promise<any> {
    const id = nextId();
    const token = `token${id}`;
    const m = this.members.get(user);
    this.emit('INTERACTION_CREATE', { id, token, type, data, guild_id: GUILD, channel_id: ID.general, member: m && { ...m }, ...extra });
    const deadline = Date.now() + 5000;
    let answer: any;
    while (Date.now() < deadline) {
      const first = this.calls.find((c) => c.path === `/interactions/${id}/${token}/callback`);
      const later = this.calls.filter((c) => c.path.includes(`/${token}`) && c.path.startsWith('/webhooks'));
      if (first && ![5, 6].includes(first.body.type)) answer = { ...first.body.data, kind: first.body.type };
      if (later.length) answer = later.at(-1)!.body;
      if (answer) break;
      await wait(5);
    }
    await this.quiet();
    if (!answer) throw new Error('Sage did not answer');
    return answer;
  }
  /** Runs a slash command and returns the answer. */
  command(user: string, name: string, options: Record<string, unknown> = {}, channel = ID.general) {
    const [top, sub] = name.split(' ');
    const list = Object.entries(options).map(([n, value]) => ({ name: n, value, type: 3 }));
    return this.interact(user, 2, { type: 1, name: top, options: sub ? [{ type: 1, name: sub, options: list }] : list }, { channel_id: channel });
  }
  menu(user: string, name: string, target: string, resolved = {}) {
    return this.interact(user, 2, { type: 3, name, target_id: target, resolved });
  }
  /** Presses the button with this label. */
  press(user: string, message: any, label: string, extra: any = {}) {
    const button = (message.components ?? []).flatMap((r: any) => r.components).find((b: any) => b.label === label);
    if (!button) throw new Error(`No button "${label}" in ${JSON.stringify(message.components)}`);
    return this.interact(user, 3, { custom_id: button.custom_id, component_type: 2 }, { message: { id: message.id ?? nextId(), embeds: message.embeds ?? [], ...message }, ...extra });
  }
  submit(user: string, custom_id: string, fields: Record<string, string>, extra: any = {}) {
    return this.interact(user, 5, { custom_id, components: Object.entries(fields).map(([id, value]) => ({ type: 1, components: [{ type: 4, custom_id: id, value }] })) }, { message: { id: nextId(), embeds: [] }, ...extra });
  }

  /** Waits until Sage has stopped making calls. */
  async quiet(ms = 40) {
    let seen = -1;
    let since = Date.now();
    while (Date.now() - since < ms) {
      const now = this.calls.length + this.aiCalls.length;
      if (now !== seen) [seen, since] = [now, Date.now()];
      await wait(5);
    }
  }
  /** Messages Sage posted in a channel. */
  posts(channel: string) {
    return this.calls.filter((c) => c.method === 'POST' && c.path === `/channels/${channel}/messages`).map((c) => c.body);
  }
  find(method: string, path: string | RegExp) {
    return this.calls.filter((c) => c.method === method && (typeof path === 'string' ? c.path === path : path.test(c.path)));
  }
}

export const textOf = (msg: any): string => [msg?.content, ...(msg?.embeds ?? []).flatMap((e: any) => [e.title, e.description, ...(e.fields ?? []).map((f: any) => `${f.name} ${f.value}`)])].filter(Boolean).join('\n');
export const say = (text: string) => [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }];
let calls = 0;
export const use = (name: string, args: unknown) => [{ type: 'function_call', name, call_id: `call_${++calls}`, arguments: JSON.stringify(args) }];

/** Starts Sage against the fake services. Each test file gets its own process, so its own Sage. */
export async function boot(env: Partial<Env> = {}) {
  const fake = new Fake();
  await fake.listen();
  const sage = await start({ token: 'test', db: ':memory:', discord: fake.url, ai: fake.url, geminiPaid: false, dailyLimit: 1, ...env });
  while (!sage.app.cache.guilds.has(GUILD) || !sage.app.appId) await wait(5);
  sage.app.set(GUILD, 'log.mod', ID.log);
  sage.app.set(GUILD, 'staff.channel', ID.staff);
  sage.app.set(GUILD, 'staff.admin_channel', ID.admins);
  await fake.quiet();
  const stop = () => {
    sage.stop();
    fake.close();
  };
  return { fake, app: sage.app, gateway: sage.gateway, g: sage.app.cache.guilds.get(GUILD)!, stop };
}
