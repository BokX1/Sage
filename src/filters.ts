// Filters: fast local checks that need no AI. The same code checks new messages and replays old ones for previews.
import { domainToUnicode } from 'node:url';
import { action, Ctx, record, show, type Args } from './actions.ts';
import { P, permsOf, type Guild } from './discord.ts';
import { punish, removeMessages } from './moderation.ts';
import type { Meta, Post, Sage } from './sage.ts';
import { clip, count, DAY, Fail, fmtTime, hidden, MIN, normal, plain } from './util.ts';

export interface Filter {
  type: keyof typeof TYPES;
  block?: string[];
  allow?: string[];
  limit?: number;
  window?: number;
  then: Then;
  for?: number;
  only: string[];
  skip: string[];
  roles: string[];
  off?: boolean;
}
export type Then = 'log' | 'delete' | 'warn' | 'timeout' | 'kick' | 'ban';

export interface Seen {
  id: string;
  channel: string;
  at: number;
  key: string;
}

/** Remembers each member's last few messages, to notice floods and copies. */
export class Tracker {
  private readonly users = new Map<string, Seen[]>();
  add(p: Post): Seen[] {
    const id = `${p.guild} ${p.user}`;
    const list = (this.users.get(id) ?? []).filter((s) => p.at - s.at < 10 * MIN).slice(-11);
    list.push({ id: p.id, channel: p.channel, at: p.at, key: clip(normal(p.text).replace(/\s+/g, ' ').trim() + (p.meta.f?.join() ?? ''), 80) });
    this.users.delete(id);
    this.users.set(id, list);
    if (this.users.size > 4000) this.users.delete(this.users.keys().next().value!);
    return list;
  }
}

/** Invite codes that belong to a server, so members may share them. */
export const ownInvites = new Map<string, Map<string, { uses: number; by: string }>>();

const URLS = /https?:\/\/[^\s<>)\]"']+/gi;
export function hosts(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.match(URLS) ?? []) {
    try {
      out.push(domainToUnicode(new URL(raw).hostname).replace(/^www\./, ''));
    } catch {}
  }
  return out;
}
const within = (host: string, list: string[] = []) => list.some((d) => host === d || host.endsWith(`.${d}`));

const OFFICIAL = [
  'discord.com', 'discord.gg', 'discord.gift', 'discord.new', 'discord.media', 'discordapp.com', 'discordapp.net', 'discordstatus.com',
  'steamcommunity.com', 'steampowered.com', 'steamstatic.com', 'steamdeck.com', 'roblox.com', 'paypal.com', 'epicgames.com', 'coinbase.com',
  'binance.com', 'metamask.io', 'opensea.io', 'tenor.com', 'giphy.com', 'youtube.com', 'youtu.be',
];
const BRANDS = ['discord', 'steamcommunity', 'steampowered', 'epicgames', 'coinbase', 'binance', 'metamask'];
const BAIT = /\b(free|gift|claim|get|giving away)\b.{0,40}\b(nitro|steam|robux|airdrop|crypto|btc|eth|skins?)\b|\bnitro\b.{0,30}\b(free|gift|months?)\b|\b(leaked|onlyfans|18\+|nudes)\b|\bcheck (this|out).{0,30}\b(game|made)\b/i;

/** Edits needed to turn one word into another, giving up after 2. */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** Explains why a message looks like a scam, or returns nothing. */
export function scam(text: string, meta: Meta): string | undefined {
  for (const [, shown, real] of text.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)/g)) {
    const [there] = hosts(real!);
    const claimed = /([\w-]+\.)+[a-z]{2,}/i.exec(shown!)?.[0].toLowerCase().replace(/^www\./, '');
    if (there && claimed && !within(there, [claimed]) && !within(claimed, [there])) return `link says ${claimed} but opens ${there}`;
  }
  const links = hosts(text).filter((h) => !within(h, OFFICIAL));
  const bait = BAIT.test(normal(text));
  for (const host of links) {
    if (/^[\d.]+$|^\[/.test(host)) return 'link to a bare IP address';
    const word = normal(host).split('.').at(-2) ?? '';
    for (const brand of BRANDS) {
      if (word.includes(brand) ? bait || /gift|nitro|free|claim|login|verif|promo|trade|airdrop/.test(normal(host)) : distance(word, brand) <= (brand.length > 9 ? 2 : 1))
        return `${host} imitates ${brand}`;
    }
  }
  if (links.length && bait) return 'link with a too-good-to-be-true offer';
  if (links.length && (meta.e || /@everyone|@here/.test(text))) return 'link sent to everyone by a member';
  return undefined;
}

const wordCache = new Map<string, RegExp>();
/** "bad*" matches any ending. Spaces and symbols between letters don't help to hide a word. */
function wordTest(words: string[]): RegExp {
  const id = words.join('\n');
  let regex = wordCache.get(id);
  if (!regex) {
    const parts = words.map((w) => normal(w.trim(), true).split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).slice(0, 4).join('[\\p{L}\\p{N}]{0,40}')).filter(Boolean);
    regex = new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|') || '(?!)'})(?![\\p{L}\\p{N}])`, 'u');
    if (wordCache.size > 200) wordCache.clear();
    wordCache.set(id, regex);
  }
  return regex;
}

const EMOJI = /<a?:\w+:\d+>|\p{Extended_Pictographic}/gu;
const RISKY = ['exe', 'scr', 'bat', 'cmd', 'msi', 'jar', 'vbs', 'ps1', 'apk', 'lnk', 'com', 'hta', 'reg'];
const extension = (name: string) => name.toLowerCase().split('.').at(-1) ?? '';

/** Each check returns a short reason when a message breaks the filter. */
const TYPES = {
  words: (p, f) => {
    const hit = wordTest(f.block ?? []).exec(normal(p.text, true)) ?? wordTest(f.block ?? []).exec(normal(p.text));
    return hit ? `blocked word "${hit[0]}"` : undefined;
  },
  links: (p, f) => {
    const hit = hosts(p.text).find((h) => (f.block?.length ? within(h, f.block) : !within(h, f.allow)));
    return hit && `link to ${hit}`;
  },
  scam: (p) => scam(p.text, p.meta),
  invites: (p, f) => {
    const code = /(?:discord(?:app)?\.com\/invite|discord\.gg|dsc\.gg|invite\.gg)\/+([\w-]+)/i.exec(p.text.normalize('NFKC'))?.[1];
    return code && !f.allow?.includes(code) && !ownInvites.get(p.guild)?.has(code) ? 'invite to another server' : undefined;
  },
  spam: (p, f, seen) => {
    const n = seen.filter((s) => p.at - s.at <= (f.window ?? 5000)).length;
    return n >= (f.limit ?? 6) ? `${n} messages in ${fmtTime(f.window ?? 5000)}` : undefined;
  },
  repeats: (p, f, seen) => {
    const key = seen.at(-1)!.key;
    const n = key ? seen.filter((s) => s.key === key && p.at - s.at <= (f.window ?? MIN)).length : 0;
    return n >= (f.limit ?? 3) ? `same message ${n} times` : undefined;
  },
  mentions: (p, f) => ((p.meta.m ?? 0) >= (f.limit ?? 6) ? `${p.meta.m} mentions` : undefined),
  caps: (p, f) => {
    const letters = p.text.replace(/<[^>]+>|https?:\S+/g, '').match(/\p{L}/gu) ?? [];
    const share = (letters.filter((l) => l !== l.toLowerCase()).length / letters.length) * 100;
    return letters.length >= 12 && share >= (f.limit ?? 75) ? `${Math.round(share)}% capital letters` : undefined;
  },
  emoji: (p, f) => {
    const n = p.text.match(EMOJI)?.length ?? 0;
    return n >= (f.limit ?? 12) ? `${n} emoji` : undefined;
  },
  lines: (p, f) => {
    const n = p.text.split('\n').length;
    return n >= (f.limit ?? 25) ? `${n} lines` : undefined;
  },
  spoilers: (p, f) => {
    const n = p.text.match(/\|\|[^|]+\|\|/g)?.length ?? 0;
    return n >= (f.limit ?? 6) ? `${n} spoilers` : undefined;
  },
  unreadable: (p) => ((p.text.normalize('NFD').match(/\p{Mn}{3,}/gu)?.length ?? 0) >= 2 ? 'unreadable text' : undefined),
  files: (p, f) => {
    if (f.limit && (p.meta.f?.length ?? 0) >= f.limit) return `${p.meta.f!.length} files`;
    const bad = p.meta.f?.find((n) => (f.allow?.length ? !f.allow.includes(extension(n)) : (f.block?.length ? f.block : f.limit ? [] : RISKY).includes(extension(n))));
    return bad && `file type .${extension(bad)}`;
  },
  trap: (_, f) => (f.only.length ? 'posted in a trap channel' : undefined),
  media: (p, f) => (f.only.length && !p.meta.f?.length && !hosts(p.text).length ? 'text in a media-only channel' : undefined),
} satisfies Record<string, (p: Post, f: Filter, seen: Seen[]) => string | undefined>;

/** Whether a channel is on a list, directly or through its thread's channel or its category. */
export function inside(g: Guild, channel: string, list: string[]): boolean {
  for (let id: string | null | undefined = channel, i = 0; id && i < 3; i++) {
    if (list.includes(id)) return true;
    id = g.channels.get(id)?.parent;
  }
  return false;
}

export function broken(g: Guild, p: Post, f: Filter, seen: Seen[]): string | undefined {
  if (f.off || (f.only.length && !inside(g, p.channel, f.only)) || inside(g, p.channel, f.skip) || f.roles.some((r) => p.roles.includes(r))) return undefined;
  return (TYPES[f.type] as (p: Post, f: Filter, seen: Seen[]) => string | undefined)(p, f, seen);
}

/** Staff are never filtered. */
export const trusted = (app: Sage, g: Guild, p: Post) =>
  app.level(g, p.user, p.roles) > 0 || !!(permsOf(g, p.user, p.roles) & P.ManageMessages);

const HARSH: Then[] = ['log', 'delete', 'warn', 'timeout', 'kick', 'ban'];
const cooled = new Map<string, number>();

/** Checks a new message. Returns true when it was dealt with, so nothing else needs to look at it. */
export async function filterPost(app: Sage, g: Guild, p: Post, seen: Seen[], edited = false): Promise<boolean> {
  let worst: { id: string; f: Filter; why: string } | undefined;
  for (const { key, data } of app.db.items<Filter>(g.id, 'filter')) {
    if (edited && (data.type === 'spam' || data.type === 'repeats' || data.type === 'trap')) continue;
    if (worst && HARSH.indexOf(data.then) <= HARSH.indexOf(worst.f.then)) continue;
    const why = broken(g, p, data, seen);
    if (why) worst = { id: key, f: data, why };
  }
  if (!worst) return false;
  const { f, why } = worst;
  const c = Ctx.auto(app, g, p.channel);
  c.target = p.user;
  const about = `Filter ${worst.id} (${f.type}): ${plain(why)}`;
  if (f.then === 'log') {
    app.note(g, 'mod', `${about}\n<@${p.user}> in <#${p.channel}>: ${hidden(p.text, 300)}`, 'warn');
    return false;
  }
  // A flood is removed as a whole, not one message at a time.
  const wave = f.type === 'spam' || f.type === 'repeats' ? seen.filter((s) => p.at - s.at <= (f.window ?? MIN) && (f.type === 'spam' || s.key === seen.at(-1)!.key)) : [];
  const ids = new Map<string, string[]>([[p.channel, [p.id]]]);
  for (const s of wave) if (s.id !== p.id) ids.set(s.channel, [...(ids.get(s.channel) ?? []), s.id]);
  for (const [channel, list] of ids) await removeMessages(c, channel, list).catch(() => {});

  const id = `${g.id} ${p.user}`;
  if ((cooled.get(id) ?? 0) > Date.now()) return true; // already punished for this same burst
  cooled.set(id, Date.now() + 10_000);
  if (cooled.size > 1000) for (const [k, until] of cooled) if (until < Date.now()) cooled.delete(k);

  let text = `Deleted a message from <@${p.user}> in <#${p.channel}>`;
  if (f.then !== 'delete') {
    const done = await punish(c, { user: p.user, action: f.then, ms: f.for, reason: why, rule: `${f.type} filter`, source: 'filter', evidence: p.text, channel: p.channel });
    text = done.text;
  }
  record(c, 'filter', `${text}\n${about}\n${hidden(p.text, 300)}`);
  return true;
}

/** Runs a check over stored messages, oldest first, without blocking Sage. */
export async function replay(app: Sage, g: Guild, test: (p: Post, seen: Seen[]) => string | undefined, days = 7) {
  const tracker = new Tracker();
  const out = { total: 0, hits: 0, members: new Set<string>(), examples: [] as string[] };
  let at = Date.now() - days * DAY;
  let last = '';
  for (;;) {
    const page = app.db.all('SELECT * FROM messages WHERE guild=? AND (created, id) > (?, ?) ORDER BY created, id LIMIT 1000', g.id, at, last);
    for (const r of page) {
      const p: Post = { id: r.id, guild: g.id, channel: r.channel, user: r.user, name: '', roles: JSON.parse(r.roles), text: r.text, meta: JSON.parse(r.meta), at: r.created };
      if (trusted(app, g, p)) continue;
      out.total++;
      const why = test(p, tracker.add(p));
      if (!why) continue;
      out.hits++;
      out.members.add(p.user);
      out.examples.push(`https://discord.com/channels/${g.id}/${p.channel}/${p.id} — ${plain(why)}`);
      if (out.examples.length > 3) out.examples.shift();
    }
    if (page.length < 1000) return out;
    at = page.at(-1)!.created;
    last = page.at(-1)!.id;
    await new Promise((next) => setImmediate(next));
  }
}
export function replayText(r: Awaited<ReturnType<typeof replay>>): string {
  if (!r.total) return 'I have no stored messages to try this on yet.';
  if (!r.hits) return `In the last 7 days this would have caught none of ${count(r.total, 'message')}.`;
  return `In the last 7 days this would have caught **${r.hits.toLocaleString('en-US')}** of ${count(r.total, 'message')}, from ${count(r.members.size, 'member')}.\n${r.examples.join('\n')}`;
}

export const explainFilter = (f: Filter) =>
  `${f.off ? '⚪ off · ' : ''}**${f.type}**${f.block?.length ? ` blocking ${plain(clip(f.block.join(', '), 200))}` : ''}${f.allow?.length ? ` allowing ${plain(clip(f.allow.join(', '), 200))}` : ''}` +
  `${f.limit ? ` · limit ${f.limit}` : ''}${f.window ? ` in ${fmtTime(f.window)}` : ''} → ${f.then}${f.for ? ` ${fmtTime(f.for)}` : ''}` +
  `${f.only.length ? ` · only in ${show('channels', f.only)}` : ''}${f.skip.length ? ` · not in ${show('channels', f.skip)}` : ''}${f.roles.length ? ` · ignores ${show('roles', f.roles)}` : ''}`;

const KINDS = 'words|links|scam|invites|spam|repeats|mentions|caps|emoji|lines|spoilers|unreadable|files|trap|media';
const OPTIONS = {
  block: 'text:3000 Words, sites or file types to block, separated by commas; * matches anything',
  allow: 'text:3000 Sites, invite codes or file types to allow, separated by commas',
  limit: 'int:1-100 How many before it triggers; a percentage for caps',
  within: 'time For spam and repeats: count messages this close together',
  then: 'pick:log|delete|warn|timeout|kick|ban What happens; default is delete',
  for: 'time Length of the timeout or ban',
  only: 'channels Only in these channels or categories',
  skip: 'channels Not in these channels or categories',
  ignore: 'roles Roles this never applies to',
} as const;

const split = (text?: string) => text?.split(',').map((x) => x.trim().toLowerCase().replace(/^(https?:\/\/)?(www\.)?|\/$|^\./g, '')).filter(Boolean);

/** You can only order what you could do yourself. */
export function mayOrder(c: Ctx, then: string, ms?: number) {
  const mine = permsOf(c.g, c.me.id, c.me.roles);
  if ((then === 'kick' && !(mine & P.Kick)) || (then === 'ban' && !(mine & P.Ban))) throw new Fail(`You need permission to ${then} members before you can make this ${then} them.`);
  if (then === 'timeout' && (!ms || ms > 28 * DAY)) throw new Fail('Say how long the timeout lasts, up to 28 days.');
}

function build(c: Ctx, a: Partial<Args<typeof OPTIONS>>, base: Filter): Filter {
  const f: Filter = {
    ...base,
    block: split(a.block) ?? base.block, allow: split(a.allow) ?? base.allow, limit: a.limit ?? base.limit, window: a.within ?? base.window,
    then: a.then ?? base.then, for: a.for ?? base.for, only: a.only ?? base.only, skip: a.skip ?? base.skip, roles: a.ignore ?? base.roles,
  };
  if (f.type === 'words' && !f.block?.length) throw new Fail('List the words to block.');
  if ((f.type === 'trap' || f.type === 'media') && !f.only.length) throw new Fail(`A ${f.type} filter needs "only": the channels it applies to.`);
  if ((f.type === 'spam' || f.type === 'repeats') && f.limit && f.limit > 11) throw new Fail('The limit for spam and repeats can be at most 11.');
  if (f.then === 'log' || f.then === 'delete' || f.then === 'warn') delete f.for;
  mayOrder(c, f.then, f.for);
  return f;
}
const NEW = (type: Filter['type']): Filter => ({ type, then: 'delete', only: [], skip: [], roles: [] });
const tryOut = async (c: Ctx, f: Filter) => replayText(await replay(c.app, c.g, (p, seen) => broken(c.g, p, f, seen)));
const suggest = { id: (c: Ctx) => c.items<Filter>('filter').map((x) => `${x.key} · ${x.data.type} → ${x.data.then}`) };

action('filter add', 'moderator', 'Add a filter that checks every message', { type: `pick!:${KINDS} What to look for`, ...OPTIONS }, (c, a) => {
  if (c.items('filter').length >= 50) throw new Fail('A server can have up to 50 filters.');
  const f = build(c, a, NEW(a.type as Filter['type']));
  const id = String(c.db.next(c.g.id, 'filter'));
  c.put('filter', id, f);
  return `Added filter ${id}: ${explainFilter(f)}`;
}, { preview: async (c, a) => { const f = build(c, a, NEW(a.type as Filter['type'])); return `**New filter:** ${explainFilter(f)}\n${await tryOut(c, f)}`; } });

action('filter edit', 'moderator', 'Change a filter', { id: 'text! Filter number', ...OPTIONS }, (c, a) => {
  const f = build(c, a, c.need<Filter>('filter', a.id));
  c.put('filter', a.id, f);
  return `Changed filter ${a.id}: ${explainFilter(f)}`;
}, {
  suggest,
  preview: async (c, a) => {
    const was = c.need<Filter>('filter', a.id);
    const f = build(c, a, was);
    return `**Filter ${a.id}**\nNow: ${explainFilter(was)}\nNew: ${explainFilter(f)}\n${await tryOut(c, f)}`;
  },
});
action('filter switch', 'moderator', 'Turn a filter on or off', { id: 'text! Filter number', on: 'bool! On or off' }, (c, a) => {
  c.put('filter', a.id, { ...c.need<Filter>('filter', a.id), off: !a.on });
  return `Turned filter ${a.id} ${a.on ? 'on' : 'off'}`;
}, { suggest });
action('filter remove', 'moderator', 'Delete a filter', { id: 'text! Filter number' }, (c, a) => {
  const f = c.need<Filter>('filter', a.id);
  c.drop('filter', a.id);
  return `Removed filter ${a.id}: ${explainFilter(f)}`;
}, { suggest });
action('filter list', 'moderator', 'Show the filters', {}, (c) =>
  c.items<Filter>('filter').map((x) => `${x.key}. ${explainFilter(x.data)}`).join('\n') || 'There are no filters yet.', { read: true });
