// Alerts for RSS, YouTube, Reddit and Twitch.
import { lookup as dnsLookup } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { action, type Ctx } from './actions.ts';
import { onJob } from './jobs.ts';
import { onStart, type Sage } from './sage.ts';
import { mayPing } from './tools.ts';
import { clip, count, Fail, fill, log, MIN, plain } from './util.ts';

// Addresses that belong to this machine, its network or its cloud provider. Feeds may never reach them.
const PRIVATE = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) PRIVATE.addSubnet(net, bits, 'ipv6');
export function isPrivate(address: string): boolean {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const ip = v4 ?? address;
  return !isIP(ip) || PRIVATE.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
}

/** Downloads a small public page. The address is checked at the moment of connecting, so it can't change in between. */
export function fetchPublic(link: string, hops = 3): Promise<string> {
  return new Promise((done, stop) => {
    const url = new URL(link);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (url.protocol !== 'https:' || (isIP(host) && isPrivate(host))) return stop(new Fail('The feed must be a public https:// address.'));
    const req = request(url, {
      timeout: 15_000, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SageBot/2; feed reader)', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' },
      lookup: (name, options, back) => dnsLookup(name, { ...options, all: true }, (error, list) => {
        if (error) return back(error, '', 4);
        const bad = list.length === 0 || list.some((x) => isPrivate(x.address));
        if (bad) return back(new Fail('The feed must be a public address.'), '', 4);
        if (options.all) (back as any)(null, list);
        else back(null, list[0]!.address, list[0]!.family);
      }),
    }, (res) => {
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (!hops) return stop(new Fail('That address redirects too often.'));
        return fetchPublic(new URL(res.headers.location, url).href, hops - 1).then(done, stop);
      }
      if (code !== 200) {
        res.resume();
        return stop(new Fail(`That address answered with an error (${code}).`));
      }
      const parts: Buffer[] = [];
      let size = 0;
      res.on('data', (part: Buffer) => {
        size += part.length;
        if (size > 2_000_000) req.destroy(new Fail('That feed is too large.'));
        else parts.push(part);
      });
      res.on('end', () => done(Buffer.concat(parts).toString()));
    });
    req.on('timeout', () => req.destroy(new Fail('That address did not answer in time.')));
    req.on('error', stop);
    req.end();
  });
}

export interface Entry {
  id: string;
  title: string;
  link: string;
}
const unescape = (text: string) => text
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
  .replace(/&#(x?)([\da-f]+);/gi, (_, hex, n) => String.fromCodePoint(Math.min(parseInt(n, hex ? 16 : 10) || 32, 0x10ffff)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

/** Reads the newest entries of an RSS or Atom feed. */
export function readFeed(xml: string): { title: string; entries: Entry[] } {
  const tag = (part: string, name: string) => unescape(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(part)?.[1] ?? '');
  const parts = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? [];
  const entries = parts.slice(0, 30).map((part) => {
    const links = [...part.matchAll(/<link\b([^>]*)>/gi)].map((m) => m[1]!);
    const atom = links.find((l) => !/rel=/.test(l) || /rel=["']alternate/.test(l)) ?? '';
    const link = tag(part, 'link') || unescape(/href=["']([^"']+)/.exec(atom)?.[1] ?? '');
    return { id: tag(part, 'guid') || tag(part, 'id') || link, title: tag(part, 'title'), link };
  }).filter((e) => e.id && /^https?:\/\//.test(e.link));
  return { title: tag(xml.replace(/<(item|entry)[\s>][\s\S]*/i, ''), 'title'), entries };
}

interface Feed {
  kind: 'rss' | 'youtube' | 'reddit' | 'twitch';
  source: string;
  name: string;
  channel: string;
  text: string;
  role?: string;
  seen: string[];
  /** Failures in a row. */
  bad?: number;
}

/** Turns what people paste into the address of a feed. */
async function resolve(kind: Feed['kind'], raw: string): Promise<string> {
  const text = raw.trim();
  if (kind === 'reddit') {
    const name = /(?:^|r\/)([A-Za-z0-9_]{2,21})\/?$/.exec(text)?.[1];
    if (!name) throw new Fail('Write the subreddit like r/aww.');
    return `https://www.reddit.com/r/${name}/new/.rss`;
  }
  if (kind === 'twitch') {
    const name = /(?:^|twitch\.tv\/)([A-Za-z0-9_]{3,25})\/?$/.exec(text)?.[1];
    if (!name) throw new Fail('Write the Twitch channel name.');
    return name.toLowerCase();
  }
  if (kind === 'youtube') {
    let id = /(UC[\w-]{22})/.exec(text)?.[1];
    if (!id) {
      const handle = /@([\w.-]{3,30})/.exec(text)?.[1] ?? /^([\w.-]{3,30})$/.exec(text)?.[1];
      if (!handle) throw new Fail('Paste the link of the YouTube channel, or its @name.');
      const page = await fetchPublic(`https://www.youtube.com/@${handle}`);
      id = /"(?:externalId|channelId|browseId)":"(UC[\w-]{22})"/.exec(page)?.[1];
      if (!id) throw new Fail('I can’t find that YouTube channel. Paste a link that contains its ID, starting with UC.');
    }
    return `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
  }
  return new URL(text).href;
}

let twitchToken: { value: string; until: number } | undefined;
async function twitch(app: Sage, name: string): Promise<{ title: string; entries: Entry[] }> {
  const { twitchId, twitchSecret } = app.env;
  if (!twitchId || !twitchSecret) throw new Fail('Twitch alerts need TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in the settings file.');
  if (!twitchToken || twitchToken.until < Date.now()) {
    const body = new URLSearchParams({ client_id: twitchId, client_secret: twitchSecret, grant_type: 'client_credentials' });
    const response = await fetch('https://id.twitch.tv/oauth2/token', { method: 'POST', body, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Fail('Twitch refused the client ID or secret.');
    const data: any = await response.json();
    twitchToken = { value: data.access_token, until: Date.now() + (data.expires_in - 300) * 1000 };
  }
  const response = await fetch(`https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(name)}`, {
    headers: { 'Client-Id': twitchId, Authorization: `Bearer ${twitchToken.value}` }, signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    twitchToken = undefined;
    throw new Fail(`Twitch answered with an error (${response.status}).`);
  }
  const { data }: any = await response.json();
  return { title: name, entries: data.map((s: any) => ({ id: s.id, title: s.title, link: `https://www.twitch.tv/${name}` })) };
}

const load = async (app: Sage, f: Pick<Feed, 'kind' | 'source'>) => (f.kind === 'twitch' ? twitch(app, f.source) : readFeed(await fetchPublic(f.source)));

const NOTES: Record<Feed['kind'], string> = { rss: '**{title}**\n{link}', youtube: '**{name}** posted a new video: {link}', reddit: '**{title}**\n{link}', twitch: '**{name}** is live: {title}\n{link}' };
action('feed add', 'admin', 'Post new videos, streams, Reddit posts or RSS entries', {
  kind: 'pick!:rss|youtube|reddit|twitch Where it comes from', source: 'text!:300 Link, channel name or subreddit', channel: 'channel Where to post; default is here',
  text: 'text:500 Message; {name}, {title} and {link} are filled in', ping: 'role Role to notify',
}, async (c, a) => {
  mayPing(c, a.ping);
  if (c.items('feed').length >= 25) throw new Fail('A server can have up to 25 feeds.');
  const { source, found } = await tryFeed(c, a.kind, a.source);
  const id = String(c.db.next(c.g.id, 'feed'));
  const f: Feed = { kind: a.kind, source, name: found.title || a.source, channel: a.channel ?? c.channel, text: a.text?.replaceAll('\\n', '\n') ?? NOTES[a.kind], role: a.ping, seen: found.entries.map((e) => e.id) };
  c.put('feed', id, f);
  c.db.job(c.g.id, 'feeds', 'all', Date.now() + 5 * MIN);
  return `Added feed ${id}: new posts from **${plain(clip(f.name, 100))}** appear in <#${f.channel}>`;
}, { preview: async (c, a) => {
  const { found } = await tryFeed(c, a.kind, a.source);
  return `**Follow ${plain(clip(found.title || a.source, 100))}** in <#${a.channel ?? c.channel}>\n${found.entries[0] ? `Latest: ${plain(clip(found.entries[0].title, 150))}` : 'It has no posts right now.'}`;
} });
async function tryFeed(c: Ctx, kind: Feed['kind'], raw: string) {
  try {
    const source = await resolve(kind, raw);
    const found = await load(c.app, { kind, source });
    if (kind === 'rss' && !found.entries.length && !found.title) throw new Fail('That address is not an RSS or Atom feed.');
    return { source, found };
  } catch (error) {
    if (error instanceof Fail) throw error;
    throw new Fail(`I can’t read that: ${plain(clip((error as Error).message, 150))}`);
  }
}
action('feed remove', 'admin', 'Stop following something', { id: 'text! Number from the list' }, (c, a) => {
  const f = c.need<Feed>('feed', a.id);
  c.drop('feed', a.id);
  return `Stopped following **${plain(clip(f.name, 100))}**`;
}, { suggest: { id: (c) => c.items<Feed>('feed').map((f) => `${f.key} · ${f.data.name}`) } });
action('feed list', 'moderator', 'Show what is being followed', {}, (c) =>
  c.items<Feed>('feed').map((f) => `${f.key}. ${f.data.kind}: **${plain(clip(f.data.name, 80))}** → <#${f.data.channel}>${(f.data.bad ?? 0) > 5 ? ` ⚠️ not answering (${count(f.data.bad!, 'try')})` : ''}`).join('\n') || 'Nothing is being followed.', { read: true });

onJob('feeds', async (app, g) => {
  for (const { key, data: f } of app.db.items<Feed>(g.id, 'feed')) {
    // Leave a broken feed alone for longer and longer.
    if (f.bad && f.bad > 3 && Math.random() > 3 / f.bad) continue;
    let next: Feed;
    try {
      const { entries } = await load(app, f);
      const fresh = entries.filter((e) => !f.seen.includes(e.id)).slice(0, 3).reverse();
      for (const e of fresh)
        await app.send(f.channel, {
          content: clip(`${f.role ? `<@&${f.role}> ` : ''}${fill(f.text, { name: plain(f.name), title: plain(clip(e.title, 200)), link: e.link })}`, 2000), allowed_mentions: { roles: f.role ? [f.role] : [] },
        });
      next = { ...f, bad: 0, seen: [...new Set([...entries.map((e) => e.id), ...f.seen])].slice(0, 60) };
    } catch (error) {
      log('warn', `feed ${key}: ${(error as Error).message}`);
      next = { ...f, bad: (f.bad ?? 0) + 1 };
    }
    if (app.db.item(g.id, 'feed', key)) app.db.put(g.id, 'feed', key, next);
  }
  return app.db.items(g.id, 'feed').length ? Date.now() + 5 * MIN : undefined;
});

onStart((app) => {
  app.on('GUILD_CREATE', (g) => {
    if (app.db.items(g.id, 'feed').length) app.db.job(g.id, 'feeds', 'all', Date.now() + MIN);
  });
  app.on('CHANNEL_DELETE', (g, d) => {
    for (const { key, data } of app.db.items<Feed>(g.id, 'feed')) if (data.channel === d.id) app.db.drop(g.id, 'feed', key);
  });
});
