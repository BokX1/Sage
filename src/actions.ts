// Every feature is an action, defined once. That one definition gives the slash command, the tool Sage's AI
// can propose, the permission check, the preview, the log entry and the undo.
import { randomBytes } from 'node:crypto';
import { DANGEROUS, DiscordError, P, PERM_NAMES, permsIn, permsOf, rank, type Guild, type Member } from './discord.ts';
import { card, SETTINGS, type Button, type Msg, type Sage } from './sage.ts';
import { clip, Fail, fmtTime, log, MIN, parseTime, plain } from './util.ts';

export const LEVELS = ['member', 'moderator', 'admin', 'owner'] as const;
export type Level = (typeof LEVELS)[number];

// An option is written as "kind[!][:limits] description". "!" means required.
type Split<S> = S extends `${infer A}|${infer B}` ? A | Split<B> : S;
type Base<K> = K extends 'int' | 'time' ? number : K extends 'bool' ? boolean : K extends 'users' | 'roles' | 'channels' ? string[] : string;
type Value<S> = S extends `${infer H} ${string}`
  ? H extends `pick!:${infer O}` ? Split<O>
  : H extends `pick:${infer O}` ? Split<O> | undefined
  : H extends `${infer K}!${string}` ? Base<K>
  : H extends `${infer K}:${string}` ? Base<K> | undefined
  : Base<H> | undefined
  : never;
export type Args<A> = { -readonly [K in keyof A]: Value<A[K]> };

export interface Result {
  text: string;
  buttons?: Button[];
  color?: 'ok' | 'info' | 'warn';
  msg?: Msg;
}
interface Extra<A> {
  /** Discord permissions that both the person and Sage must have. */
  needs?: bigint;
  /** Changes nothing: no preview, log or undo. */
  read?: true;
  /** Everyone can see the answer. */
  open?: true;
  /** Slash commands also show the preview and wait for Apply. */
  confirm?: true;
  /** Kept out of the AI's list, for things that only make sense as a command. */
  noAi?: true;
  /** What the change will do, in more detail than its options. */
  preview?: (c: Ctx, a: A) => string | Promise<string>;
  /** Fills in choices while someone types. */
  suggest?: Partial<Record<keyof A, (c: Ctx, typed: string) => string[]>>;
}
export interface Action extends Extra<any> {
  name: string;
  level: number;
  about: string;
  options: Map<string, Option>;
  run: (c: Ctx, a: any) => Promise<Result | string> | Result | string;
}
export interface Option {
  kind: string;
  need: boolean;
  limits?: string;
  about: string;
}

export const ACTIONS = new Map<string, Action>();

export function readSpec(spec: string): Option {
  const [, kind, need, limits, about] = /^(\w+)(!?)(?::(\S+))? (.+)$/.exec(spec)!;
  return { kind: kind!, need: !!need, limits, about: about! };
}

export function action<const A extends Record<string, string>>(
  name: string, level: Level, about: string, options: A,
  run: (c: Ctx, a: Args<A>) => Promise<Result | string> | Result | string, extra: Extra<Args<A>> = {},
) {
  if (ACTIONS.has(name)) throw new Error(`Action "${name}" is defined twice`);
  ACTIONS.set(name, {
    ...extra, name, about, run, level: LEVELS.indexOf(level),
    options: new Map(Object.entries(options).map(([key, spec]) => [key, readSpec(spec)])),
  });
}

/** How to put something back. Stored as data, so undo still works after a restart. */
export type Undo =
  | { t: 'set'; key: string; was: unknown; now: unknown }
  | { t: 'item'; kind: string; key: string; was: unknown; now: unknown }
  | { t: 'rest'; m: string; p: string; b?: unknown }
  | { t: 'job'; kind: string; key: string; due?: number; data?: unknown }
  | { t: 'case'; id: number }
  | { t: 'xp'; user: string; was: number };

export interface Actor {
  id: string;
  roles: string[];
  level: number;
}

/** Everything one request needs: who asked, where, and a record of how to undo it. */
export class Ctx {
  undo: Undo[] = [];
  /** The member this is about, for the log and for undo checks. */
  target: string | undefined;
  /** Set when Sage acts on its own rather than for a person. */
  auto = false;
  /** Names the AI may use instead of real IDs, such as "user1". */
  alias = new Map<string, string>();
  /** Lowest level that may undo this, when it is not simply the level of whoever did it. */
  undoLevel: number | undefined;
  readonly app: Sage;
  readonly g: Guild;
  readonly me: Actor;
  readonly channel: string;

  constructor(app: Sage, g: Guild, me: Actor, channel: string) {
    this.app = app;
    this.g = g;
    this.me = me;
    this.channel = channel;
  }

  static auto(app: Sage, g: Guild, channel = '') {
    const c = new Ctx(app, g, { id: app.cache.me, roles: g.mine, level: 3 }, channel);
    c.auto = true;
    return c;
  }

  get db() {
    return this.app.db;
  }
  get<T = any>(key: string) {
    return this.app.get<T>(this.g.id, key);
  }
  set(key: string, now: unknown) {
    this.undo.push({ t: 'set', key, was: this.db.get('SELECT 1 FROM settings WHERE guild=? AND key=?', this.g.id, key) ? this.get(key) : null, now });
    this.app.set(this.g.id, key, now);
  }
  item<T = any>(kind: string, key: string) {
    return this.db.item<T>(this.g.id, kind, key);
  }
  items<T = any>(kind: string) {
    return this.db.items<T>(this.g.id, kind);
  }
  put(kind: string, key: string, now: unknown) {
    this.undo.push({ t: 'item', kind, key, was: this.item(kind, key) ?? null, now });
    this.db.put(this.g.id, kind, key, now);
  }
  drop(kind: string, key: string) {
    const was = this.item(kind, key);
    if (was === undefined) return false;
    this.undo.push({ t: 'item', kind, key, was, now: null });
    return this.db.drop(this.g.id, kind, key);
  }
  /** Finds a record by its key, or explains that there is none. */
  need<T = any>(kind: string, key: string, word = kind): T {
    const found = this.item<T>(kind, key);
    if (found === undefined) throw new Fail(`There is no ${word} called "${plain(clip(key, 60))}".`);
    return found;
  }
  job(kind: string, key: string, due: number, data?: unknown) {
    this.undo.push({ t: 'job', kind, key });
    this.db.job(this.g.id, kind, key, due, data);
  }

  /** Changes something on Discord. `back` is the call that reverses it. */
  async call<T = any>(method: string, path: string, body?: unknown, back?: [method: string, path: string, body?: unknown]): Promise<T> {
    const result = await this.app.rest.call<T>(method, path, body, this.reason());
    if (back) this.undo.push({ t: 'rest', m: back[0], p: back[1], b: back[2] });
    return result;
  }
  why = '';
  private reason() {
    return `${this.auto ? 'Sage' : `Asked by ${this.me.id}`}${this.why ? `: ${this.why}` : ''}`;
  }

  /** Stops anyone from using Sage on someone at or above their own rank. */
  async target_(id: string, verb: string): Promise<Member | undefined> {
    this.target = id;
    if (id === this.app.cache.me) throw new Fail(`I can't ${verb} myself.`);
    if (id === this.g.owner) throw new Fail(`Nobody can ${verb} the server owner.`);
    if (!this.auto && id === this.me.id) throw new Fail(`You can't ${verb} yourself.`);
    const member = await this.app.member(this.g, id);
    if (!member) return undefined;
    const theirs = rank(this.g, id, member.roles);
    if (this.auto) {
      if (this.app.level(this.g, id, member.roles) > 0) throw new Fail(`I never ${verb} staff on my own.`);
    } else if (theirs >= rank(this.g, this.me.id, this.me.roles)) throw new Fail(`<@${id}> has a role as high as yours or higher.`);
    if (theirs >= this.app.rank(this.g)) throw new Fail(`<@${id}> has a role as high as mine or higher. Move my role up in Server Settings.`);
    return member;
  }

  /** Checks a role before Sage hands it out. `self` means members will get it without staff choosing them. */
  role(id: string, self = false) {
    const role = this.g.roles.get(id);
    if (!role || id === this.g.id) throw new Fail('That role does not exist.');
    if (role.managed) throw new Fail(`**${plain(role.name)}** is managed by an app or by boosts, so nobody can hand it out.`);
    if (role.pos >= this.app.rank(this.g)) throw new Fail(`**${plain(role.name)}** is above my own role. Move my role up in Server Settings.`);
    if (!this.auto && role.pos >= rank(this.g, this.me.id, this.me.roles)) throw new Fail(`**${plain(role.name)}** is as high as your own role or higher.`);
    const extra = role.perms & ~permsOf(this.g, this.me.id, this.me.roles);
    if (!this.auto && extra) throw new Fail(`**${plain(role.name)}** has permissions you don't have yourself.`);
    if (self && role.perms & DANGEROUS) throw new Fail(`**${plain(role.name)}** has staff permissions, so members can't be given it automatically.`);
    return role;
  }
}

/** Says what is missing, or returns nothing when the person may do this. */
export function blocked(c: Ctx, a: Action): string | undefined {
  const rule = c.item<{ level?: number; role?: string }>('access', a.name);
  const level = rule?.level ?? a.level;
  if (c.me.level < level && !(rule?.role && c.me.roles.includes(rule.role)))
    return level === 0 ? 'You can’t use this.' : `Only ${level === 3 ? 'the server owner' : `${LEVELS[level]}s`} can do this.`;
  if (!a.needs) return undefined;
  const missing = (have: bigint) => [...PERM_NAMES].filter(([bit]) => a.needs! & bit & ~have).map(([, name]) => name).join(', ');
  const yours = missing(permsOf(c.g, c.me.id, c.me.roles));
  if (yours) return `You need the ${yours} permission for this.`;
  const mine = missing(permsOf(c.g, c.app.cache.me, c.g.mine));
  return mine ? `I need the ${mine} permission for this. Add it to my role in Server Settings.` : undefined;
}

/** Being able to name a channel is not enough: the person must be able to see it, and do this there. */
function inChannel(c: Ctx, id: string, needs = 0n) {
  const channel = c.g.channels.get(id);
  if (c.auto || !channel) return;
  const mine = permsIn(c.g, channel, c.me.id, c.me.roles);
  if (!(mine & P.ViewChannel)) throw new Fail('You can’t use a channel that you can’t see.');
  const missing = [...PERM_NAMES].filter(([bit]) => needs & (P.ManageMessages | P.ManageChannels) & bit & ~mine).map(([, name]) => name);
  if (missing.length) throw new Fail(`You need the ${missing.join(', ')} permission in <#${id}> for this.`);
}

const list = (raw: unknown) => (Array.isArray(raw) ? raw.map(String) : String(raw).match(/<[@#&!\w:]+>|"[^"]+"|[^\s,]+/g)) ?? [];

/** Turns what a person or the AI wrote into a checked value. */
export async function coerce(c: Ctx, o: Option, raw: unknown, name: string): Promise<any> {
  const text = String(raw).trim().replace(/^"(.*)"$/s, '$1');
  switch (o.kind) {
    case 'text':
      if (o.limits && text.length > Number(o.limits)) throw new Fail(`"${name}" can be at most ${o.limits} characters.`);
      return text;
    case 'pick': {
      const found = o.limits!.split('|').find((x) => x === text.toLowerCase());
      if (!found) throw new Fail(`"${name}" must be one of: ${o.limits!.replaceAll('|', ', ')}.`);
      return found;
    }
    case 'bool':
      if (/^(true|yes|on|1)$/i.test(text)) return true;
      if (/^(false|no|off|0)$/i.test(text)) return false;
      throw new Fail(`"${name}" must be yes or no.`);
    case 'int': {
      const n = Number(text);
      const [low, high] = (o.limits ?? '0-1000000000').split('-').map(Number) as [number, number];
      if (!Number.isInteger(n) || n < low || n > high) throw new Fail(`"${name}" must be a whole number from ${low} to ${high}.`);
      return n;
    }
    case 'time': {
      const ms = typeof raw === 'number' ? raw : parseTime(text);
      if (!ms || ms > 366 * 24 * 60 * MIN) throw new Fail(`"${name}" must be a length of time up to a year, like 10m, 2h or 7d.`);
      return ms;
    }
    case 'users':
    case 'roles':
    case 'channels': {
      const one = { ...o, kind: o.kind.slice(0, -1) };
      const out: string[] = [];
      for (const part of list(raw)) out.push(await coerce(c, one, part, name));
      return [...new Set(out)];
    }
    case 'message': {
      const m = /(\d{16,20})\/(\d{16,20})$/.exec(c.alias.get(text) ?? text) ?? (/^\d{16,20}$/.test(text) ? ['', c.channel, text] : null);
      if (!m || !c.g.channels.has(m[1]!)) throw new Fail(`"${name}" must be a link to a message in this server.`);
      inChannel(c, m[1]!);
      return `${m[1]}/${m[2]}`;
    }
  }
  const known = c.alias.get(text.replace(/^@/, '')) ?? text;
  const id = /^(?:<(?:@[!&]?|#))?(\d{16,20})>?$/.exec(known)?.[1];
  if (o.kind === 'user') return id ?? findUser(c, text);
  const pool = o.kind === 'role' ? c.g.roles : c.g.channels;
  const want = text.replace(/^[@#]/, '').toLowerCase();
  const exact = id && pool.has(id) ? id : o.kind === 'channel' && /^(here|this|#?this channel)$/i.test(text) ? c.channel : undefined;
  const matches = exact ? [] : [...pool.values()].filter((x) => x.name.toLowerCase().replace(/^@/, '') === want);
  const found = exact ?? (matches.length === 1 ? matches[0]!.id : undefined);
  if (found) {
    if (o.kind === 'channel') inChannel(c, found);
    return found;
  }
  throw new Fail(`${matches.length ? 'More than one' : 'No'} ${o.kind} is called "${plain(clip(want, 60))}".`);
}

async function findUser(c: Ctx, text: string): Promise<string> {
  const want = text.replace(/^@/, '').toLowerCase();
  if (!want) throw new Fail('Say which member you mean.');
  const found: any[] = await c.app.rest.get(`/guilds/${c.g.id}/members/search?limit=10&query=${encodeURIComponent(want.slice(0, 32))}`);
  const exact = found.filter((m) => [m.user.username, m.user.global_name, m.nick].some((x) => x?.toLowerCase() === want));
  const pick = exact.length ? exact : found;
  if (pick.length === 1) return pick[0].user.id;
  if (!pick.length) throw new Fail(`I can't find a member called "${plain(clip(want, 32))}".`);
  throw new Fail(`Several members match "${plain(clip(want, 32))}": ${pick.slice(0, 5).map((m) => `<@${m.user.id}>`).join(', ')}. Mention the one you mean.`);
}

export async function readArgs(c: Ctx, a: Action, raw: Record<string, unknown>): Promise<Record<string, any>> {
  const out: Record<string, any> = {};
  for (const [name, option] of a.options) {
    const value = raw[name];
    if (value === undefined || value === null || value === '') {
      if (option.need) throw new Fail(`"${name}" is missing: ${option.about.toLowerCase()}.`);
    } else out[name] = await coerce(c, option, value, name);
  }
  const unknown = Object.keys(raw).find((key) => !a.options.has(key));
  if (unknown) throw new Fail(`/${a.name} has no option called "${plain(clip(unknown, 40))}".`);
  return out;
}

export function show(kind: string, value: any): string {
  if (Array.isArray(value)) return value.length ? value.map((v) => show(kind.slice(0, -1), v)).join(' ') : 'none';
  if (value === null || value === undefined) return 'not set';
  if (kind === 'user') return `<@${value}>`;
  if (kind === 'role') return `<@&${value}>`;
  if (kind === 'channel') return `<#${value}>`;
  if (kind === 'time') return fmtTime(value);
  if (kind === 'bool') return value ? 'yes' : 'no';
  return clip(String(value), 300);
}

export async function describe(c: Ctx, a: Action, args: any): Promise<string> {
  if (a.preview) return a.preview(c, args);
  const parts = [...a.options].filter(([k]) => args[k] !== undefined).map(([k, o]) => `${k}: ${show(o.kind, args[k])}`);
  return `**${a.about}**${parts.length ? `\n${parts.join('\n')}` : ''}`;
}

const DISCORD_HELP: Record<number, string> = {
  50013: 'Discord blocked this because I’m missing a permission, or my role is too low.',
  50001: 'Discord blocked this because I can’t see that channel.',
  10007: 'That person is not in this server.',
  10013: 'That user does not exist.',
  10008: 'That message no longer exists.',
  10026: 'That person is not banned.',
};
export function explain(error: unknown): string {
  if (error instanceof Fail) return error.message;
  if (error instanceof DiscordError) return DISCORD_HELP[error.code] ?? `Discord refused this: ${plain(clip(error.message, 200))}`;
  log('error', 'action failed', error);
  return 'Something went wrong on my side. The details are in my log.';
}

/** Checks, runs and records one action. */
export async function run(c: Ctx, a: Action, args: any): Promise<Result> {
  const no = c.auto ? undefined : blocked(c, a);
  if (no) throw new Fail(no);
  for (const [name, { kind }] of a.options) {
    if (kind === 'channel') inChannel(c, args[name] ?? c.channel, a.needs);
    if (kind === 'message' && args[name]) inChannel(c, args[name].split('/')[0], a.needs);
  }
  let result: Result | string;
  try {
    result = await a.run(c, args);
  } catch (error) {
    // Part of it may already have happened. Keep the way back.
    if (!a.read && c.undo.length) {
      const id = record(c, a.name, `Stopped partway: ${explain(error)}`);
      return { text: `${explain(error)}\nPart of this was already done.`, color: 'warn', buttons: undoButton(c, id) };
    }
    throw error;
  }
  const out: Result = { color: a.read ? 'info' : 'ok', ...(typeof result === 'string' ? { text: result } : result) };
  // What members do for themselves, like setting a reminder, is not a staff change. It stays out of the log.
  if (!a.read && a.level > 0) out.buttons = [...(out.buttons ?? []), ...undoButton(c, record(c, a.name, out.text))];
  return out;
}
export const asMsg = (r: Result): Msg => r.msg ?? card(r.text, r.color, r.buttons);

const undoButton = (c: Ctx, id: number): Button[] => (c.undo.length ? [{ id: `undo:${id}`, label: 'Undo' }] : []);

/** Writes the log entry that undo reads from. */
export function record(c: Ctx, name: string, summary: string): number {
  if (c.me.level === 0 && !c.auto) return 0; // members' own actions are not staff changes
  const { id } = c.db.run(
    'INSERT INTO log(guild,staff,level,action,target,summary,undo,created) VALUES(?,?,?,?,?,?,?,?)',
    c.g.id, c.me.id, c.undoLevel ?? (c.auto ? 0 : c.me.level), name, c.target ?? null, clip(summary, 500), c.undo.length ? JSON.stringify(c.undo) : null, Date.now(),
  );
  for (const step of c.undo) if (step.t === 'case') c.db.run('UPDATE cases SET log=? WHERE guild=? AND id=?', id, c.g.id, step.id);
  c.app.note(c.g, 'mod', `${summary}\n-# #${id} · ${c.auto ? 'automatic' : `<@${c.me.id}>`} · /${name}`, c.auto ? 'warn' : 'ok');
  return id;
}

/** Runs after a case is undone, so AI rules learn that they were wrong. */
export const onCaseUndone: ((app: Sage, g: Guild, id: number) => void)[] = [];

export async function undo(c: Ctx, id: number): Promise<string> {
  const row = c.db.get('SELECT * FROM log WHERE guild=? AND id=?', c.g.id, id);
  if (!row) throw new Fail(`There is no change #${id} in this server.`);
  if (row.undone) throw new Fail(`Change #${id} was already undone by <@${row.undone}>.`);
  if (!row.undo) throw new Fail(`Change #${id} can't be undone.`);
  const a = ACTIONS.get(row.action);
  const no = a && blocked(c, a);
  if (no) throw new Fail(no);
  if (!a && c.me.level < 1) throw new Fail('Only moderators can do this.');
  const steps: Undo[] = JSON.parse(row.undo).reverse();
  const power = steps.reduce((sum, s) => sum | (s.t === 'rest' ? powerFor(s.p) : 0n), 0n);
  if (power & ~permsOf(c.g, c.me.id, c.me.roles)) throw new Fail("You don't have the Discord permission this needs.");
  if (row.level > c.me.level) throw new Fail(`Only ${row.level === 3 ? 'the server owner' : `${LEVELS[row.level]}s`} can undo this.`);
  if (row.target && row.target !== c.me.id) await c.target_(row.target, 'change');
  if (row.target === c.me.id && c.me.level < 3) throw new Fail("You can't undo something that was done to you.");

  const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  for (const s of steps) {
    const now = s.t === 'set' ? c.get(s.key) : s.t === 'item' ? c.item(s.kind, s.key) : undefined;
    const expected = s.t === 'set' ? (s.now ?? SETTINGS.get(s.key)?.def ?? null) : s.t === 'item' ? s.now : undefined;
    if ((s.t === 'set' || s.t === 'item') && !same(now, expected) && !sameStepLater(steps, s))
      throw new Fail(`This was changed again after #${id}, so undoing it would overwrite the newer change.`);
  }

  // Claim it first so two people pressing Undo together can't run it twice.
  if (!c.db.run('UPDATE log SET undone=? WHERE id=? AND undone IS NULL', c.me.id, id).changes) throw new Fail('Someone just undid this.');
  const failed: string[] = [];
  for (const s of steps) {
    try {
      if (s.t === 'set') c.app.set(c.g.id, s.key, s.was);
      else if (s.t === 'item') s.was === null ? c.db.drop(c.g.id, s.kind, s.key) : c.db.put(c.g.id, s.kind, s.key, s.was);
      else if (s.t === 'job') s.due ? c.db.job(c.g.id, s.kind, s.key, s.due, s.data) : c.db.unjob(c.g.id, s.kind, s.key);
      else if (s.t === 'xp') c.db.run('UPDATE xp SET xp=? WHERE guild=? AND user=?', s.was, c.g.id, s.user);
      else if (s.t === 'rest') await c.app.rest.call(s.m, s.p, s.b, `Undo #${id} by ${c.me.id}`);
      else {
        c.db.run("UPDATE cases SET state='undone' WHERE guild=? AND id=?", c.g.id, s.id);
        for (const hook of onCaseUndone) hook(c.app, c.g, s.id);
      }
    } catch (error) {
      failed.push(explain(error));
    }
  }
  if (failed.length === steps.length) {
    c.db.run('UPDATE log SET undone=NULL WHERE id=?', id);
    throw new Fail(failed[0]!);
  }
  const text = `Undid #${id}: ${row.summary}${failed.length ? `\nSome of it could not be undone: ${failed[0]}` : ''}`;
  c.app.note(c.g, 'mod', `${text}\n-# <@${c.me.id}>`, 'info');
  return text;
}

/** The Discord permission a person needs before Sage repeats a call like this for them. */
const powerFor = (path: string) =>
  path.includes('/bans') ? P.Ban
  : /\/roles(\/|$)/.test(path) ? P.ManageRoles
  : /\/members\//.test(path) ? P.Moderate
  : /\/messages\//.test(path) ? P.ManageMessages
  : /\/channels/.test(path) ? P.ManageChannels
  : P.ManageGuild;

/** True when an earlier step in the list touches the same thing, so this one is expected to differ. */
function sameStepLater(steps: Undo[], s: Undo): boolean {
  const id = (x: Undo) => (x.t === 'set' ? `s ${x.key}` : x.t === 'item' ? `i ${x.kind} ${x.key}` : '');
  return steps.slice(0, steps.indexOf(s)).some((x) => id(x) === id(s));
}

export interface Step {
  name: string;
  args: Record<string, any>;
}
export interface Proposal {
  staff: string;
  steps: Step[];
  ask?: string;
  until: number;
}

/** Saves a change that waits for Apply, and shows what it will do. */
export async function propose(c: Ctx, steps: Step[], ask?: string, intro = ''): Promise<Msg> {
  const id = randomBytes(6).toString('hex');
  const previews: string[] = [];
  let final = false;
  for (const step of steps) {
    const a = ACTIONS.get(step.name)!;
    previews.push(await describe(c, a, step.args));
    final ||= NO_UNDO.has(step.name);
  }
  c.db.put(c.g.id, 'pending', id, { staff: c.me.id, steps, ask, until: Date.now() + 15 * MIN } satisfies Proposal);
  const text = `${intro ? `${intro}\n\n` : ''}${previews.join('\n\n')}${final ? '\n\n⚠️ Part of this can’t be undone.' : ''}`;
  return card(text, final ? 'warn' : 'info', [
    { id: `ok:${id}`, label: 'Apply', look: final ? 'bad' : 'good' },
    ...(ask ? [{ id: `edit:${id}`, label: 'Edit' }] : []),
    { id: `no:${id}`, label: 'Cancel' },
  ]);
}
/** A button that lets any staff member with the right permissions run these steps later. */
export function offer(app: Sage, g: Guild, steps: Step[], label: string, look?: Button['look']): Button {
  const id = randomBytes(6).toString('hex');
  app.db.put(g.id, 'pending', id, { staff: '', steps, until: Date.now() + 7 * 24 * 60 * MIN } satisfies Proposal);
  return { id: `${steps.length ? 'ok' : 'no'}:${id}`, label, look };
}

/** Actions that Discord gives no way to reverse. */
export const NO_UNDO = new Set(['kick', 'purge', 'softban', 'delete', 'forget']);
