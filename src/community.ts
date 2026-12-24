// Community features: levels, starboard, polls, giveaways, birthdays, highlights, AFK, invites,
// temporary voice channels and counters.
import { randomInt } from 'node:crypto';
import { action, Ctx } from './actions.ts';
import { P, permsIn, type Guild } from './discord.ts';
import { inside, ownInvites } from './filters.ts';
import { onButton } from './interact.ts';
import { onJob } from './jobs.ts';
import { onPost } from './messages.ts';
import { card, onStart, setting, type Msg, type Sage } from './sage.ts';
import { parseAt, zoneOf } from './tools.ts';
import { clip, count, DAY, Fail, fill, fmtTime, HOUR, log, MIN, normal, plain, when } from './util.ts';

setting('levels.on', 'bool Members earn levels by talking', false);
setting('levels.channel', 'channel Where new levels are announced; empty means where they happen');
setting('levels.announce', 'bool Announce new levels', true);
setting('levels.skip', 'channels Channels that earn nothing', []);
setting('stars.channel', 'channel Where popular messages are collected');
setting('stars.emoji', 'text:80 Reaction that counts', '⭐');
setting('stars.count', 'int:1-100 Reactions needed', 3);
setting('birthdays.channel', 'channel Where birthdays are announced');
setting('birthdays.role', 'role Role for people whose birthday it is');
setting('birthdays.text', 'text:1000 Birthday text', '🎂 Happy birthday, {user}!');
setting('voice.create', 'channel Joining this voice channel creates a temporary one');

// --- Levels ---

/** Total points needed to reach a level. Each level takes a little longer than the one before. */
export const pointsFor = (level: number) => {
  let sum = 0;
  for (let l = 0; l < level; l++) sum += 5 * l * l + 50 * l + 100;
  return sum;
};
export function levelAt(points: number): number {
  let level = 0;
  for (let left = points; (left -= 5 * level * level + 50 * level + 100) >= 0; ) level++;
  return level;
}

onPost(55, async ({ app, g, p }) => {
  if (!app.get<boolean>(g.id, 'levels.on') || inside(g, p.channel, app.get<string[]>(g.id, 'levels.skip'))) return;
  const old = app.db.get('SELECT xp, last FROM xp WHERE guild=? AND user=?', g.id, p.user);
  if (old && p.at - old.last < MIN) return;
  const xp = (old?.xp ?? 0) + randomInt(15, 26);
  app.db.run('INSERT INTO xp VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET xp=excluded.xp, last=excluded.last', g.id, p.user, xp, p.at);
  const level = levelAt(xp);
  if (level === levelAt(old?.xp ?? 0)) return;
  await reward(app, g, p.user, p.roles, level);
  if (!app.get<boolean>(g.id, 'levels.announce')) return;
  await app.send(app.get<string | null>(g.id, 'levels.channel') ?? p.channel, { content: `🎉 <@${p.user}> reached level **${level}**!`, allowed_mentions: { users: [p.user] } });
});
async function reward(app: Sage, g: Guild, user: string, roles: string[], level: number) {
  const c = Ctx.auto(app, g);
  for (const { key, data } of app.db.items<string>(g.id, 'levelrole')) {
    if (Number(key) > level || roles.includes(data)) continue;
    try {
      c.role(data, true);
      await c.call('PUT', `/guilds/${g.id}/members/${user}/roles/${data}`);
    } catch (error) {
      log('warn', `level role: ${(error as Error).message}`);
    }
  }
}
action('level show', 'member', 'Show a member’s level', { who: 'user Member; default is you' }, (c, a) => {
  const who = a.who ?? c.me.id;
  const row = c.db.get('SELECT xp FROM xp WHERE guild=? AND user=?', c.g.id, who);
  if (!row) return `<@${who}> has no level yet.`;
  const level = levelAt(row.xp);
  const place = Number(c.db.get('SELECT count(*) AS n FROM xp WHERE guild=? AND xp>?', c.g.id, row.xp)!.n) + 1;
  const [from, to] = [pointsFor(level), pointsFor(level + 1)];
  const bar = Math.round(((row.xp - from) / (to - from)) * 12);
  return `<@${who}> is level **${level}** and number **${place}** here\n${'█'.repeat(bar)}${'░'.repeat(12 - bar)} ${row.xp - from} of ${to - from}`;
}, { read: true, open: true });
action('level top', 'member', 'Show the most active members', {}, (c) =>
  c.db.all('SELECT user, xp FROM xp WHERE guild=? ORDER BY xp DESC LIMIT 10', c.g.id).map((r, n) => `**${n + 1}.** <@${r.user}> · level ${levelAt(r.xp)}`).join('\n') || 'Nobody has a level yet.', { read: true, open: true });
action('level reward', 'admin', 'Give a role at a level', { level: 'int!:1-500 Level', role: 'role Role; leave empty to remove the reward' }, (c, a) => {
  if (!a.role) {
    if (!c.drop('levelrole', String(a.level))) throw new Fail(`Level ${a.level} has no reward.`);
    return `Removed the reward for level ${a.level}`;
  }
  c.role(a.role, true);
  c.put('levelrole', String(a.level), a.role);
  return `Members get <@&${a.role}> at level ${a.level}`;
}, { needs: P.ManageRoles });
action('level rewards', 'member', 'Show the roles you can earn', {}, (c) =>
  c.items<string>('levelrole').sort((x, y) => Number(x.key) - Number(y.key)).map((r) => `Level ${r.key}: <@&${r.data}>`).join('\n') || 'There are no level rewards.', { read: true });
action('level set', 'admin', 'Set a member’s level', { who: 'user! Member', level: 'int!:0-500 New level' }, async (c, a) => {
  const was = c.db.get('SELECT xp FROM xp WHERE guild=? AND user=?', c.g.id, a.who)?.xp ?? 0;
  c.target = a.who;
  c.undo.push({ t: 'xp', user: a.who, was });
  c.db.run('INSERT INTO xp VALUES(?,?,?,0) ON CONFLICT DO UPDATE SET xp=excluded.xp', c.g.id, a.who, pointsFor(a.level));
  const member = await c.app.member(c.g, a.who);
  if (member) await reward(c.app, c.g, a.who, member.roles, a.level);
  return `Changed the level of <@${a.who}> from ${levelAt(was)} to ${a.level}`;
});

// --- Starboard ---

async function star(app: Sage, g: Guild, d: any) {
  const board = app.get<string | null>(g.id, 'stars.channel');
  const emoji = app.get<string>(g.id, 'stars.emoji').replace(/\ufe0f/g, '');
  if (!board || d.channel_id === board || String(d.emoji.name).replace(/\ufe0f/g, '') !== emoji.replace(/^<a?:(\w+):\d+>$/, '$1')) return;
  const channel = g.channels.get(d.channel_id);
  // Never copy a message out of a channel that members can't see.
  if (!channel || !(permsIn(g, channel, '', []) & P.ViewChannel)) return;
  const m = await app.rest.get(`/channels/${d.channel_id}/messages/${d.message_id}`);
  const n = m.reactions?.find((r: any) => String(r.emoji.name).replace(/\ufe0f/g, '') === String(d.emoji.name).replace(/\ufe0f/g, ''))?.count ?? 0;
  const posted = app.db.item<string>(g.id, 'star', m.id);
  if (posted === '') return; // being posted right now
  if (!posted && n < app.get<number>(g.id, 'stars.count')) return;
  const image = m.attachments?.find((a: any) => a.width)?.url;
  const msg: Msg = {
    content: `${app.get(g.id, 'stars.emoji')} **${n}** <#${d.channel_id}>`,
    embeds: [{ author: { name: m.author.global_name ?? m.author.username }, description: `${clip(m.content, 3000)}\n\n[Go to message](https://discord.com/channels/${g.id}/${d.channel_id}/${m.id})`, color: 0xf5c542, image: image && { url: image }, timestamp: m.timestamp }],
  };
  if (posted) await app.edit(board, posted, msg);
  else {
    app.db.put(g.id, 'star', m.id, '');
    try {
      app.db.put(g.id, 'star', m.id, (await app.send(board, msg)).id);
    } catch (error) {
      app.db.drop(g.id, 'star', m.id);
      throw error;
    }
  }
}

/** A deleted message, such as a removed scam, does not live on in the starboard. */
async function unstar(app: Sage, g: Guild, ids: string[]) {
  const board = app.get<string | null>(g.id, 'stars.channel');
  for (const id of ids) {
    const posted = app.db.item<string>(g.id, 'star', id);
    if (posted === undefined) continue;
    app.db.drop(g.id, 'star', id);
    if (posted && board) await app.rest.call('DELETE', `/channels/${board}/messages/${posted}`).catch(() => {});
  }
}

// --- Polls and giveaways ---

action('poll', 'moderator', 'Start a poll', {
  question: 'text!:300 Question', answers: 'text!:600 2 to 10 answers, separated by |', hours: 'int:1-768 How long it runs; default is 24', several: 'bool People can choose more than one', channel: 'channel Where; default is here',
}, async (c, a) => {
  const answers = a.answers.split('|').map((x) => x.trim()).filter(Boolean);
  if (answers.length < 2 || answers.length > 10 || answers.some((x) => x.length > 55)) throw new Fail('Write 2 to 10 answers of at most 55 characters each, separated by |.');
  const channel = a.channel ?? c.channel;
  const { id } = await c.app.send(channel, { poll: { question: { text: a.question }, answers: answers.map((text) => ({ poll_media: { text } })), duration: a.hours ?? 24, allow_multiselect: a.several ?? false } });
  c.undo.push({ t: 'rest', m: 'DELETE', p: `/channels/${channel}/messages/${id}` });
  return `Started a poll in <#${channel}>`;
});

interface Giveaway {
  prize: string;
  winners: number;
  ends: number;
  channel: string;
  message: string;
  role?: string;
  done?: string[];
}
// People who joined are kept apart from the giveaway itself, one small record each.
const entries = (app: Sage, g: Guild, id: string) => app.db.all('SELECT key FROM items WHERE guild=? AND kind=?', g.id, `join ${id}`).map((r) => String(r.key));
const giveawayCard = (id: string, x: Giveaway, joined = 0): Msg => card(
  x.done ? `**${plain(x.prize)}**\nWon by ${x.done.map((u) => `<@${u}>`).join(', ') || 'nobody, because nobody joined'}` : `**${plain(x.prize)}**\nEnds ${when(x.ends)} · ${count(x.winners, 'winner')}${x.role ? ` · only for <@&${x.role}>` : ''}`,
  x.done ? 'info' : 'ok', x.done ? [] : [{ id: `join:${id}`, label: `Join (${joined})`, look: 'good' }], '🎁 Giveaway',
);
action('giveaway start', 'moderator', 'Start a giveaway', { prize: 'text!:200 What people can win', for: 'time! How long it runs', winners: 'int:1-20 Number of winners', role: 'role Only members with this role can join', channel: 'channel Where; default is here' }, async (c, a) => {
  if (a.for < MIN) throw new Fail('A giveaway lasts at least a minute.');
  const id = String(c.db.next(c.g.id, 'giveaway'));
  const x: Giveaway = { prize: a.prize, winners: a.winners ?? 1, ends: Date.now() + a.for, channel: a.channel ?? c.channel, message: '', role: a.role };
  x.message = (await c.app.send(x.channel, giveawayCard(id, x))).id;
  c.undo.push({ t: 'rest', m: 'DELETE', p: `/channels/${x.channel}/messages/${x.message}` });
  c.put('giveaway', id, x);
  c.job('giveaway', id, x.ends);
  return `Started giveaway ${id} for **${plain(a.prize)}** in <#${x.channel}>`;
});
onButton('join', async (i, id) => {
  const c = i.ctx();
  const x = c.need<Giveaway>('giveaway', id!);
  if (x.done || x.ends < Date.now()) throw new Fail('This giveaway has ended.');
  if (x.role && !c.me.roles.includes(x.role)) throw new Fail(`Only members with <@&${x.role}> can join.`);
  // Pressing again takes you out.
  if (!c.db.drop(c.g.id, `join ${id}`, i.user)) c.db.put(c.g.id, `join ${id}`, i.user, 1);
  await i.update(giveawayCard(id!, x, entries(i.app, c.g, id!).length));
});
async function finish(app: Sage, g: Guild, id: string, x: Giveaway) {
  const pool = entries(app, g, id).filter((u) => !x.done?.includes(u));
  const winners: string[] = [];
  while (winners.length < x.winners && pool.length) {
    const user = pool.splice(randomInt(pool.length), 1)[0]!;
    if (await app.member(g, user)) winners.push(user); // people who have left can't win
  }
  x.done = winners;
  app.db.put(g.id, 'giveaway', id, x);
  await app.edit(x.channel, x.message, giveawayCard(id, x)).catch(() => {});
  if (winners.length) await app.send(x.channel, { content: `🎁 Congratulations ${winners.map((u) => `<@${u}>`).join(', ')}! You won **${plain(x.prize)}**.`, allowed_mentions: { users: winners } });
}
onJob('giveaway', async (app, g, id) => {
  const x = app.db.item<Giveaway>(g.id, 'giveaway', id);
  if (x && !x.done) await finish(app, g, id, x);
});
action('giveaway end', 'moderator', 'End a giveaway now, or draw new winners if it is over', { id: 'text! Giveaway number' }, async (c, a) => {
  const x = c.need<Giveaway>('giveaway', a.id);
  const again = !!x.done;
  c.db.unjob(c.g.id, 'giveaway', a.id);
  await finish(c.app, c.g, a.id, x);
  return again ? `Drew new winners for giveaway ${a.id}` : `Ended giveaway ${a.id}`;
});

// --- Birthdays ---

action('birthday set', 'member', 'Save your birthday; the year is never asked', { day: 'int!:1-31 Day', month: 'int!:1-12 Month' }, (c, a) => {
  if (a.day > new Date(Date.UTC(2024, a.month, 0)).getUTCDate()) throw new Fail('That day does not exist.');
  c.db.put(c.g.id, 'birthday', c.me.id, `${a.month}-${a.day}`);
  return 'Saved. I will remember it on the day.';
}, { noAi: true });
action('birthday remove', 'member', 'Forget your birthday', {}, (c) => (c.db.drop(c.g.id, 'birthday', c.me.id) ? 'Forgotten.' : 'I did not have your birthday.'), { noAi: true });
onJob('birthday', async (app, g) => {
  const zone = zoneOf(app, g);
  const [month, day] = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'numeric', day: 'numeric' }).format(Date.now()).split('/');
  const role = app.get<string | null>(g.id, 'birthdays.role');
  const channel = app.get<string | null>(g.id, 'birthdays.channel');
  const c = Ctx.auto(app, g);
  for (const { key: user, data } of app.db.items<string>(g.id, 'birthday')) {
    if (data !== `${month}-${day}` || !(await app.member(g, user))) continue;
    if (channel) await app.send(channel, { content: fill(app.get(g.id, 'birthdays.text'), { user: `<@${user}>`, server: g.name }), allowed_mentions: { users: [user] } });
    if (role) {
      c.role(role, true);
      await c.call('PUT', `/guilds/${g.id}/members/${user}/roles/${role}`);
      app.db.job(g.id, 'unrole', `${user} ${role}`, Date.now() + DAY);
    }
  }
  return parseAt('09:00', zone, Date.now() + HOUR);
});

// --- Highlights and AFK ---

action('highlight add', 'member', 'Get a private message when a word is used', { word: 'text!:40 Word or name' }, (c, a) => {
  const word = normal(a.word).trim();
  if (word.length < 3) throw new Fail('Choose a word of at least 3 letters.');
  const mine = c.item<string[]>('highlight', c.me.id) ?? [];
  if (mine.length >= 10) throw new Fail('You can have up to 10 words.');
  c.db.put(c.g.id, 'highlight', c.me.id, [...new Set([...mine, word])]);
  return `I will tell you when someone says "${plain(word)}".`;
}, { noAi: true });
action('highlight remove', 'member', 'Stop following a word', { word: 'text!:40 Word or name' }, (c, a) => {
  const mine = (c.item<string[]>('highlight', c.me.id) ?? []).filter((w) => w !== normal(a.word).trim());
  if (mine.length) c.db.put(c.g.id, 'highlight', c.me.id, mine);
  else c.db.drop(c.g.id, 'highlight', c.me.id);
  return `You now follow: ${mine.map(plain).join(', ') || 'nothing'}.`;
}, { noAi: true });
const told = new Map<string, number>();
onPost(80, async ({ app, g, p }) => {
  const all = app.db.items<string[]>(g.id, 'highlight');
  if (!all.length) return;
  const said = new Set(normal(p.text).match(/[\p{L}\p{N}_-]+/gu) ?? []);
  const text = ` ${normal(p.text)} `;
  for (const { key: user, data } of all) {
    if (user === p.user) continue;
    const word = data.find((w) => (/\s/.test(w) ? text.includes(` ${w} `) : said.has(w)));
    const id = `${user} ${p.channel}`;
    if (!word || (told.get(id) ?? 0) > Date.now() - 5 * MIN) continue;
    told.set(id, Date.now());
    if (told.size > 2000) told.clear();
    const member = await app.member(g, user);
    const channel = g.channels.get(p.channel);
    // Only if they could have read it themselves.
    if (!member || !channel || !(permsIn(g, channel, user, member.roles) & P.ViewChannel)) continue;
    await app.dm(user, card(`"${plain(word)}" was mentioned in <#${p.channel}> of **${plain(g.name)}**:\n${plain(clip(p.text, 500))}\n[Go to message](https://discord.com/channels/${g.id}/${p.channel}/${p.id})`));
  }
});

action('afk', 'member', 'Tell people that you are away', { why: 'text:150 Why, or when you will be back' }, (c, a) => {
  c.db.put(c.g.id, 'afk', c.me.id, { why: a.why ?? '', since: Date.now() });
  return 'You are marked as away until your next message.';
}, { noAi: true });
onPost(57, async ({ app, g, p, raw }) => {
  const mine = app.db.item(g.id, 'afk', p.user);
  if (mine && Date.now() - mine.since > 5000) {
    app.db.drop(g.id, 'afk', p.user);
    await app.send(p.channel, card(`Welcome back, <@${p.user}>. You were away for ${fmtTime(Date.now() - mine.since)}.`));
  }
  for (const u of (raw.mentions ?? []).slice(0, 3)) {
    const away = app.db.item(g.id, 'afk', u.id);
    if (away && u.id !== p.user) await app.send(p.channel, card(`<@${u.id}> is away${away.why ? `: ${plain(away.why)}` : ''} (${when(away.since)})`));
  }
});

// --- Invites ---

async function loadInvites(app: Sage, g: Guild) {
  if (!app.can(g, P.ManageGuild)) return;
  const list = await app.rest.get<any[]>(`/guilds/${g.id}/invites`);
  ownInvites.set(g.id, new Map(list.map((x) => [x.code, { uses: x.uses ?? 0, by: x.inviter?.id ?? '' }])));
}
async function invitedBy(app: Sage, g: Guild, user: string) {
  const before = ownInvites.get(g.id);
  if (!before) return;
  await loadInvites(app, g);
  const used = [...(ownInvites.get(g.id) ?? [])].find(([code, x]) => x.uses > (before.get(code)?.uses ?? 0));
  if (!used?.[1].by) return;
  app.db.put(g.id, 'invited', user, used[1].by);
  app.note(g, 'members', `<@${user}> was invited by <@${used[1].by}> (\`${used[0]}\`)`);
}
action('invites', 'member', 'Show how many people a member has invited', { who: 'user Member; default is you' }, (c, a) => {
  const who = a.who ?? c.me.id;
  const n = c.db.get("SELECT count(*) AS n FROM items WHERE guild=? AND kind='invited' AND data=?", c.g.id, JSON.stringify(who))!.n;
  const by = c.item<string>('invited', who);
  return `<@${who}> has invited ${count(n, 'member')}.${by ? ` They were invited by <@${by}>.` : ''}`;
}, { read: true, open: true });

// --- Temporary voice channels ---

async function voice(app: Sage, g: Guild, d: any) {
  const hub = app.get<string | null>(g.id, 'voice.create');
  if (hub && d.channel_id === hub && d.was !== hub) {
    const parent = g.channels.get(hub)?.parent;
    const name = clip(d.member?.nick ?? d.member?.user?.global_name ?? d.member?.user?.username ?? 'New', 80);
    const room = await app.rest.call('POST', `/guilds/${g.id}/channels`, {
      name: `${name}’s room`, type: 2, parent_id: parent, permission_overwrites: [...(g.channels.get(hub)?.over ?? []), { id: d.user_id, type: 1, allow: String(P.ManageChannels | P.MoveMembers | P.Connect), deny: '0' }],
    });
    app.db.put(g.id, 'room', room.id, d.user_id);
    await app.rest.call('PATCH', `/guilds/${g.id}/members/${d.user_id}`, { channel_id: room.id }).catch(() => emptyRoom(app, g, room.id));
  }
  if (d.was && d.was !== d.channel_id) await emptyRoom(app, g, d.was);
}
async function emptyRoom(app: Sage, g: Guild, id: string) {
  if (!app.db.item(g.id, 'room', id) || [...g.voice.values()].includes(id)) return;
  app.db.drop(g.id, 'room', id);
  if (g.channels.has(id)) await app.rest.call('DELETE', `/channels/${id}`).catch(() => {});
}

// --- Counters ---

const COUNTS: Record<string, (app: Sage, g: Guild) => number> = {
  members: (_, g) => g.count,
  channels: (_, g) => g.channels.size,
  roles: (_, g) => g.roles.size - 1,
  voice: (_, g) => g.voice.size,
};
action('counter add', 'admin', 'Show a live number as a channel name', { what: 'pick!:members|channels|roles|voice What to count', name: 'text:60 Name with {count}, like "Members: {count}"' }, async (c, a) => {
  const name = a.name ?? `${a.what[0]!.toUpperCase()}${a.what.slice(1)}: {count}`;
  if (!name.includes('{count}')) throw new Fail('The name needs {count} in it.');
  const made = await c.call('POST', `/guilds/${c.g.id}/channels`, { name: fill(name, { count: COUNTS[a.what]!(c.app, c.g).toLocaleString('en-US') }), type: 2, position: 0, permission_overwrites: [{ id: c.g.id, type: 0, deny: String(P.Connect) }] });
  c.undo.push({ t: 'rest', m: 'DELETE', p: `/channels/${made.id}` });
  c.put('counter', made.id, { what: a.what, name });
  c.db.job(c.g.id, 'counter', 'all', Date.now() + 10 * MIN);
  return `Added the counter <#${made.id}>. Delete the channel to remove it.`;
}, { needs: P.ManageChannels });
onJob('counter', async (app, g) => {
  const all = app.db.items<{ what: string; name: string }>(g.id, 'counter');
  for (const { key, data } of all) {
    const channel = g.channels.get(key);
    if (!channel) {
      app.db.drop(g.id, 'counter', key);
      continue;
    }
    const name = fill(data.name, { count: COUNTS[data.what]!(app, g).toLocaleString('en-US') });
    if (name !== channel.name) await app.rest.call('PATCH', `/channels/${key}`, { name });
  }
  // Discord allows two name changes per ten minutes.
  return all.length ? Date.now() + 10 * MIN : undefined;
});

onStart((app) => {
  app.on('MESSAGE_REACTION_ADD MESSAGE_REACTION_REMOVE', (g, d) => star(app, g, d));
  app.on('MESSAGE_DELETE MESSAGE_DELETE_BULK', (g, d) => unstar(app, g, d.ids ?? [d.id]));
  app.on('GUILD_MEMBER_ADD', (g, d) => invitedBy(app, g, d.user.id));
  app.on('INVITE_CREATE', (g, d) => void ownInvites.get(g.id)?.set(d.code, { uses: 0, by: d.inviter?.id ?? '' }));
  app.on('INVITE_DELETE', (g, d) => void ownInvites.get(g.id)?.delete(d.code));
  app.on('VOICE_STATE_UPDATE', (g, d) => voice(app, g, d));
  app.on('CHANNEL_DELETE', (g, d) => void app.db.drop(g.id, 'room', d.id));
  app.on('GUILD_CREATE', async (g) => {
    if (!app.db.get("SELECT 1 FROM jobs WHERE guild=? AND kind='birthday'", g.id)) app.db.job(g.id, 'birthday', 'daily', parseAt('09:00', zoneOf(app, g)));
    for (const { key } of app.db.items(g.id, 'room')) await emptyRoom(app, g, key);
    await loadInvites(app, g);
  });
});
