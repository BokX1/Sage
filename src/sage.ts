// The running bot: database, Discord connection, settings and the event list that features plug into.
import { Db } from './db.ts';
import {
  Cache, DiscordError, P, permsIn, permsOf, rank, Rest, toMember,
  type Channel, type FilePart, type Guild, type Member,
} from './discord.ts';
import { clip, Fail, log } from './util.ts';

export interface Env {
  token: string;
  db: string;
  discord?: string;
  openrouter?: string;
  openai?: string;
  typesafe?: string;
  gemini?: string;
  geminiPaid: boolean;
  anthropic?: string;
  deepseek?: string;
  kimi?: string;
  /** Any other provider: its address, key, price, and whether it promised not to train on what it gets. */
  aiUrl?: string;
  aiKey?: string;
  aiPrice?: string;
  aiPrivate?: boolean;
  model?: string;
  judgeModel?: string;
  rulesModel?: string;
  dailyLimit: number;
  twitchId?: string;
  twitchSecret?: string;
  /** Tests point AI calls at a local server. */
  ai?: string;
}

export const COLORS = { ok: 0x4a7c23, info: 0x4a6fa5, warn: 0xd9902f, bad: 0xb83a3a } as const;
export type Color = keyof typeof COLORS;

export interface Button {
  id: string;
  label: string;
  look?: 'main' | 'good' | 'bad';
}
export interface Msg {
  content?: string;
  embeds?: any[];
  components?: any[];
  allowed_mentions?: { parse?: string[]; users?: string[]; roles?: string[] };
  files?: FilePart[];
  message_reference?: { message_id: string; fail_if_not_exists: false };
  poll?: unknown;
  attachments?: [];
}

const LOOKS = { main: 1, good: 3, bad: 4 };

export function rows(buttons: Button[]): any[] {
  const out: any[] = [];
  for (let i = 0; i < buttons.length && i < 25; i += 5)
    out.push({
      type: 1,
      components: buttons.slice(i, i + 5).map((b) => ({
        type: 2, custom_id: b.id, label: clip(b.label, 80), style: b.look ? LOOKS[b.look] : 2,
      })),
    });
  return out;
}

/** A message with a coloured bar and optional buttons. This is how Sage says almost everything. */
export const card = (text: string, color: Color = 'info', buttons: Button[] = [], title?: string): Msg => ({
  embeds: [{ title, description: clip(text, 4000), color: COLORS[color] }],
  components: rows(buttons),
});

export interface Post {
  id: string;
  guild: string;
  channel: string;
  user: string;
  name: string;
  roles: string[];
  text: string;
  meta: Meta;
  at: number;
}
/** What Sage remembers about a message besides its text. Short names because there is one per message. */
export interface Meta {
  /** Member mentions. */ m?: number;
  /** Mentions everyone or a role. */ e?: 1;
  /** File names. */ f?: string[];
}

interface SettingDef {
  key: string;
  spec: string;
  def: unknown;
  level: number;
}
export const SETTINGS = new Map<string, SettingDef>();
/** Declares a server setting. `spec` is written like an action option: "channel Where welcomes go". */
export function setting(key: string, spec: string, def: unknown = null, level = 2) {
  SETTINGS.set(key, { key, spec, def, level });
}

setting('log.mod', 'channel Where cases and changes are logged');
setting('log.messages', 'channel Where edited and deleted messages are logged');
setting('log.members', 'channel Where joins, leaves and role changes are logged');
setting('log.server', 'channel Where channel, role and server changes are logged');
setting('log.voice', 'channel Where voice joins and leaves are logged');
setting('staff.channel', 'channel Private channel where reports, appeals and alerts wait for staff');
setting('staff.admin_channel', 'channel Private channel for admins only: fairness notes and rogue staff alerts', null, 3);
setting('staff.mods', 'roles Extra roles that count as moderators', [], 3);
setting('staff.admins', 'roles Extra roles that count as admins', [], 3);
setting('messages.days', 'int:0-14 Days to keep messages for rule previews', 7);

/** Features add their event handlers here. They run once, before Sage connects. */
export const starters: ((app: Sage) => unknown)[] = [];
export const onStart = (work: (app: Sage) => unknown) => void starters.push(work);

type Handler = (g: Guild, data: any) => unknown;

export class Sage {
  readonly env: Env;
  readonly db: Db;
  readonly rest: Rest;
  readonly cache = new Cache();
  /** Set once Discord says which application this is. */
  appId = '';
  readonly started = Date.now();
  private readonly handlers = new Map<string, Handler[]>();
  private readonly known = new Map<string, unknown>();
  private readonly notes = new Map<string, any[]>();

  constructor(env: Env) {
    this.env = env;
    this.db = new Db(env.db);
    this.rest = new Rest(env.token, env.discord);
  }

  on(types: string, handler: Handler) {
    for (const type of types.split(' ')) this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
  }

  /** Runs every handler for an event. One failing feature never stops another. */
  async emit(type: string, g: Guild, data: any) {
    for (const handler of this.handlers.get(type) ?? []) {
      try {
        await handler(g, data);
      } catch (error) {
        if (error instanceof Fail || (error instanceof DiscordError && error.status < 500)) log('warn', `${type}: ${error.message}`);
        else log('error', `${type} handler failed`, error);
      }
    }
  }

  get<T = any>(guild: string, key: string): T {
    const id = `${guild} ${key}`;
    if (!this.known.has(id)) {
      const row = this.db.get('SELECT value FROM settings WHERE guild=? AND key=?', guild, key);
      if (this.known.size > 5000) this.known.clear();
      this.known.set(id, row ? JSON.parse(row.value) : (SETTINGS.get(key)?.def ?? null));
    }
    return this.known.get(id) as T;
  }
  /** Saves a setting. Null puts it back to its default. */
  set(guild: string, key: string, value: unknown) {
    this.known.delete(`${guild} ${key}`);
    if (value === null || value === undefined) this.db.run('DELETE FROM settings WHERE guild=? AND key=?', guild, key);
    else
      this.db.run(
        'INSERT INTO settings VALUES(?,?,?) ON CONFLICT DO UPDATE SET value = excluded.value',
        guild, key, JSON.stringify(value),
      );
  }

  /** Deletes everything about a server. */
  erase(guild: string) {
    this.db.tx(() => {
      for (const table of ['settings', 'items', 'counters', 'cases', 'cases_text', 'log', 'messages', 'verdicts', 'jobs', 'xp', 'spend'])
        this.db.run(`DELETE FROM ${table} WHERE guild=?`, guild);
    });
    this.known.clear();
  }

  /** 0 member, 1 moderator, 2 admin, 3 owner. */
  level(g: Guild, user: string, roles: string[]): number {
    if (user === g.owner) return 3;
    const perms = permsOf(g, user, roles);
    const has = (key: string) => this.get<string[]>(g.id, key).some((id) => roles.includes(id));
    if (perms & P.ManageGuild || has('staff.admins')) return 2;
    return perms & P.Moderate || has('staff.mods') ? 1 : 0;
  }

  async member(g: Guild, id: string): Promise<Member | undefined> {
    try {
      return toMember(await this.rest.get(`/guilds/${g.id}/members/${id}`));
    } catch (error) {
      if (error instanceof DiscordError && error.status === 404) return undefined;
      throw error;
    }
  }

  /** Whether Sage has these permissions, in one channel or across the server. */
  can(g: Guild, perms: bigint, channel?: Channel) {
    const mine = channel ? permsIn(g, channel, this.cache.me, g.mine) : permsOf(g, this.cache.me, g.mine);
    return (mine & perms) === perms;
  }
  rank(g: Guild) {
    return rank(g, this.cache.me, g.mine);
  }

  send(channel: string, msg: Msg): Promise<{ id: string; channel_id: string }> {
    const { files, ...body } = msg;
    return this.rest.call('POST', `/channels/${channel}/messages`, { allowed_mentions: { parse: [] }, ...body }, undefined, files);
  }
  edit(channel: string, id: string, msg: Msg) {
    return this.rest.call('PATCH', `/channels/${channel}/messages/${id}`, { allowed_mentions: { parse: [] }, ...msg });
  }

  /** Messages a member directly. Many people block this, so failing is normal. */
  async dm(user: string, msg: Msg): Promise<boolean> {
    try {
      const { id } = await this.rest.call('POST', '/users/@me/channels', { recipient_id: user });
      await this.send(id, msg);
      return true;
    } catch {
      return false;
    }
  }

  /** Adds a line to a log channel. Lines are grouped so a busy server does not hit rate limits. */
  note(g: Guild, kind: 'mod' | 'messages' | 'members' | 'server' | 'voice', text: string, color: Color = 'info') {
    const channel = this.get<string | null>(g.id, `log.${kind}`);
    if (!channel) return;
    let waiting = this.notes.get(channel);
    if (!waiting) {
      this.notes.set(channel, (waiting = []));
      setTimeout(() => {
        const lines = this.notes.get(channel) ?? [];
        this.notes.delete(channel);
        for (let i = 0; i < lines.length; i += 5)
          this.send(channel, { embeds: lines.slice(i, i + 5) }).catch((e) => log('warn', `log channel: ${e.message}`));
      }, 1200).unref();
    }
    if (waiting.length < 50) waiting.push({ description: clip(text, 1100), color: COLORS[color], timestamp: new Date().toISOString() });
  }

  /** Puts something in front of staff. Returns false when there is nowhere to put it. */
  async alert(g: Guild, msg: Msg, admin = false): Promise<{ id: string; channel_id: string } | undefined> {
    const channel = admin
      ? this.get<string | null>(g.id, 'staff.admin_channel')
      : (this.get<string | null>(g.id, 'staff.channel') ?? this.get<string | null>(g.id, 'log.mod'));
    if (!channel) return undefined;
    try {
      return await this.send(channel, msg);
    } catch (error) {
      log('warn', `could not post to the staff channel of ${g.id}: ${(error as Error).message}`);
      return undefined;
    }
  }
}
