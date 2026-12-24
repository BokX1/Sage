// Server tools: welcomes, roles, automatic replies, posts, reminders, clean-up and activity logs.
import { action, Ctx, type Args } from './actions.ts';
import { P, permsOf, TEXT, type Guild } from './discord.ts';
import { onButton } from './interact.ts';
import { onJob } from './jobs.ts';
import { onPost } from './messages.ts';
import { removeMessages } from './moderation.ts';
import { card, COLORS, onStart, setting, type Msg, type Sage } from './sage.ts';
import { born, clip, DAY, Fail, fill, fmtTime, HOUR, log, MIN, plain, when } from './util.ts';

setting('time.zone', 'text:40 Time zone for schedules and birthdays, like Europe/Berlin', 'UTC');
setting('welcome.channel', 'channel Where new members are welcomed');
setting('welcome.text', 'text:1500 Welcome text; {user}, {name}, {server} and {count} are filled in', 'Welcome {user}! You are member number {count}.');
setting('welcome.dm', 'text:1500 Private message for new members');
setting('goodbye.channel', 'channel Where leaving members are mentioned');
setting('goodbye.text', 'text:1500 Goodbye text', '{name} left the server.');
setting('roles.join', 'roles Roles every new member gets', []);
setting('roles.bots', 'roles Roles every new bot gets', []);
setting('roles.voice', 'role Role members have while they are in a voice channel');
setting('roles.restore', 'bool Give returning members their old roles back, except staff roles', false);
setting('replies.prefix', 'text:3 Sign in front of custom commands', '!');

// --- Welcomes and roles ---

const words = (g: Guild, user: any) => ({ user: `<@${user.id}>`, name: plain(user.global_name ?? user.username), server: g.name, count: g.count });

/** Gives several roles, leaving out any that would be unsafe to hand out automatically. */
async function giveRoles(c: Ctx, user: string, ids: string[]) {
  for (const id of ids) {
    try {
      c.role(id, true);
      await c.call('PUT', `/guilds/${c.g.id}/members/${user}/roles/${id}`);
    } catch (error) {
      log('warn', `automatic role: ${(error as Error).message}`);
    }
  }
}
const raiding = (app: Sage, g: Guild) => (app.db.item<{ until: number }>(g.id, 'raid', 'now')?.until ?? 0) > Date.now();

async function welcome(app: Sage, g: Guild, d: any) {
  if (raiding(app, g)) return;
  const c = Ctx.auto(app, g);
  await giveRoles(c, d.user.id, app.get<string[]>(g.id, d.user.bot ? 'roles.bots' : 'roles.join'));
  if (d.user.bot) return;
  const old = app.get<boolean>(g.id, 'roles.restore') && app.db.item<string[]>(g.id, 'roles', d.user.id);
  if (old) await giveRoles(c, d.user.id, old.filter((id) => g.roles.has(id) && !g.roles.get(id)!.managed));
  const channel = app.get<string | null>(g.id, 'welcome.channel');
  if (channel) await app.send(channel, { content: fill(app.get(g.id, 'welcome.text'), words(g, d.user)), allowed_mentions: { users: [d.user.id] } });
  const dm = app.get<string | null>(g.id, 'welcome.dm');
  if (dm) await app.dm(d.user.id, card(fill(dm, words(g, d.user)), 'ok', [], g.name));
}

const remember = (app: Sage, g: Guild, user: string, roles: string[]) => {
  if (roles.length && app.get<boolean>(g.id, 'roles.restore') && String(app.db.item<string[]>(g.id, 'roles', user) ?? '') !== String(roles)) app.db.put(g.id, 'roles', user, roles);
};
onPost(50, ({ app, g, p }) => remember(app, g, p.user, p.roles));

action('role give', 'moderator', 'Give a member a role, for good or for a while', { who: 'user! Member', role: 'role! Role', for: 'time Take it away again after this long' }, async (c, a) => {
  if (!(await (a.who === c.me.id ? c.app.member(c.g, a.who) : c.target_(a.who, 'change')))) throw new Fail('They are not in this server.');
  c.role(a.role);
  c.target = a.who;
  const path = `/guilds/${c.g.id}/members/${a.who}/roles/${a.role}`;
  await c.call('PUT', path, undefined, ['DELETE', path]);
  if (a.for) c.job('unrole', `${a.who} ${a.role}`, Date.now() + a.for);
  return `Gave <@${a.who}> the role <@&${a.role}>${a.for ? ` for ${fmtTime(a.for)}` : ''}`;
}, { needs: P.ManageRoles });
action('role take', 'moderator', 'Take a role away from a member', { who: 'user! Member', role: 'role! Role' }, async (c, a) => {
  if (a.who !== c.me.id) await c.target_(a.who, 'change');
  c.role(a.role);
  const path = `/guilds/${c.g.id}/members/${a.who}/roles/${a.role}`;
  await c.call('DELETE', path, undefined, ['PUT', path]);
  c.db.unjob(c.g.id, 'unrole', `${a.who} ${a.role}`);
  return `Took the role <@&${a.role}> from <@${a.who}>`;
}, { needs: P.ManageRoles });
onJob('unrole', async (app, g, key) => {
  const [user, role] = key.split(' ');
  if (g.roles.has(role!) && (await app.member(g, user!))) await app.rest.call('DELETE', `/guilds/${g.id}/members/${user}/roles/${role}`, undefined, 'Temporary role ended');
});

interface Panel {
  roles: string[];
  one?: boolean;
}
action('role panel', 'admin', 'Post buttons that let members pick their own roles', {
  roles: 'roles! Up to 25 roles', text: 'text:1000 Text above the buttons', one: 'bool Members can only have one of these at a time', channel: 'channel Where; default is here',
}, async (c, a) => {
  if (a.roles.length > 25) throw new Fail('A panel can have up to 25 roles.');
  const names = a.roles.map((id) => c.role(id, true).name);
  const id = String(c.db.next(c.g.id, 'panel'));
  const channel = a.channel ?? c.channel;
  const { id: message } = await c.app.send(channel, card(a.text ?? 'Pick your roles:', 'info', a.roles.map((role, n) => ({ id: `role:${id}:${role}`, label: names[n]! }))));
  c.undo.push({ t: 'rest', m: 'DELETE', p: `/channels/${channel}/messages/${message}` });
  c.put('panel', id, { roles: a.roles, one: a.one } satisfies Panel);
  return `Posted a role panel in <#${channel}> with ${a.roles.map((r) => `<@&${r}>`).join(' ')}`;
}, { needs: P.ManageRoles });
onButton('role', async (i, id, role) => {
  const panel = i.ctx().item<Panel>('panel', id!);
  if (!panel?.roles.includes(role!)) throw new Fail('This panel is no longer in use.');
  const c = Ctx.auto(i.app, i.g!);
  c.role(role!, true); // the role may have gained staff permissions since
  const mine: string[] = i.raw.member.roles;
  const path = (r: string) => `/guilds/${c.g.id}/members/${i.user}/roles/${r}`;
  if (mine.includes(role!)) {
    await c.call('DELETE', path(role!));
    return i.say(card(`Removed <@&${role}>.`));
  }
  if (panel.one) for (const other of panel.roles) if (mine.includes(other)) await c.call('DELETE', path(other));
  await c.call('PUT', path(role!));
  await i.say(card(`You now have <@&${role}>.`, 'ok'));
});

/** Discord writes a custom emoji as "name:id" and a normal one as itself. */
const emojiKey = (text: string) => /<a?:(\w+:\d+)>/.exec(text)?.[1] ?? text.trim().replace(/\ufe0f/g, '');
const eventKey = (e: any) => (e.id ? `${e.name}:${e.id}` : String(e.name).replace(/\ufe0f/g, ''));
action('role reaction', 'admin', 'Give a role to members who react to a message', { message: 'message! Link to the message', emoji: 'text!:80 Emoji', role: 'role! Role; leave the emoji and choose the same role again to stop' }, async (c, a) => {
  const [channel, id] = a.message.split('/');
  const emoji = emojiKey(a.emoji);
  const key = `${id} ${emoji}`;
  if (c.item('react', key) === a.role) {
    c.drop('react', key);
    return `Reacting with ${a.emoji} no longer gives <@&${a.role}>`;
  }
  c.role(a.role, true);
  await c.call('PUT', `/channels/${channel}/messages/${id}/reactions/${encodeURIComponent(emoji)}/@me`);
  c.put('react', key, a.role);
  return `Reacting with ${a.emoji} on that message now gives <@&${a.role}>`;
}, { needs: P.ManageRoles });
async function reacted(app: Sage, g: Guild, d: any, on: boolean) {
  if (d.user_id === app.cache.me || d.member?.user?.bot) return;
  const role = app.db.item<string>(g.id, 'react', `${d.message_id} ${eventKey(d.emoji)}`);
  if (!role) return;
  const c = Ctx.auto(app, g);
  c.role(role, true);
  await c.call(on ? 'PUT' : 'DELETE', `/guilds/${g.id}/members/${d.user_id}/roles/${role}`);
}

// --- Automatic replies and custom commands ---

interface Reply {
  match: 'command' | 'contains' | 'exact' | 'starts';
  when: string;
  text: string;
}
const answered = new Map<string, number>();
action('reply add', 'admin', 'Answer automatically, or make a custom command', {
  when: 'text!:100 Command name, or the words to react to', text: 'text!:1800 What to answer; {user}, {server}, {count} and {args} are filled in', match: 'pick:command|contains|exact|starts How to match; default is a custom command',
}, (c, a) => {
  const match = a.match ?? 'command';
  const name = a.when.toLowerCase().replace(match === 'command' ? /^[^\p{L}\p{N}]+/u : /^$/, '');
  if (!name || (match === 'command' && /\s/.test(name))) throw new Fail('A command name is one word.');
  if (c.items('reply').length >= 200) throw new Fail('A server can have up to 200 replies.');
  c.put('reply', name, { match, when: name, text: a.text } satisfies Reply);
  return match === 'command' ? `Members can now use **${plain(c.get('replies.prefix') + name)}**` : `I now answer messages that ${match === 'exact' ? 'are exactly' : match === 'starts' ? 'start with' : 'contain'} "${plain(name)}"`;
});
const replies = { when: (c: Ctx) => c.items<Reply>('reply').map((r) => r.key) };
action('reply remove', 'admin', 'Remove an automatic reply or custom command', { when: 'text! Name or words' }, (c, a) => {
  const key = a.when.toLowerCase().replace(/^[^\p{L}\p{N}]+/u, '');
  c.need('reply', key, 'reply');
  c.drop('reply', key);
  return `Removed the reply for "${plain(key)}"`;
}, { suggest: replies });
action('reply list', 'member', 'Show the custom commands', {}, (c) => {
  const all = c.items<Reply>('reply').filter((r) => c.me.level > 0 || r.data.match === 'command');
  return clip(all.map((r) => (r.data.match === 'command' ? `**${plain(c.get('replies.prefix') + r.key)}**` : `"${plain(r.key)}" (${r.data.match})`)).join(', '), 3500) || 'There are no custom commands.';
}, { read: true, open: true });
onPost(60, async ({ app, g, p, raw }) => {
  const said = p.text.toLowerCase().trim();
  const prefix = app.get<string>(g.id, 'replies.prefix');
  if (!said) return;
  let hit: Reply | undefined;
  let rest = '';
  if (said.startsWith(prefix)) {
    const name = said.slice(prefix.length).split(/\s/)[0]!;
    hit = app.db.item<Reply>(g.id, 'reply', name);
    if (hit?.match !== 'command') hit = undefined;
    rest = p.text.trim().slice(prefix.length + name.length).trim();
  }
  hit ??= app.db.items<Reply>(g.id, 'reply').find(({ data: r }) =>
    r.match === 'exact' ? said === r.when : r.match === 'starts' ? said.startsWith(r.when) : r.match === 'contains' && new RegExp(`(?<![\\p{L}\\p{N}])${r.when.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(said))?.data;
  if (!hit) return;
  const key = `${p.channel} ${hit.when}`;
  if ((answered.get(key) ?? 0) > Date.now() - 4000) return;
  answered.set(key, Date.now());
  if (answered.size > 1000) answered.clear();
  await app.send(p.channel, { content: clip(fill(hit.text, { ...words(g, raw.author), args: plain(rest) }), 2000), message_reference: { message_id: p.id, fail_if_not_exists: false } });
});

// --- Posts: now, later, repeated or sticky ---

const CONTENT = {
  text: 'text!:3500 What to say; write \\n for a new line', title: 'text:200 Title', color: 'text:7 Colour, like #4a7c23', image: 'text:500 Link to an image', ping: 'role Role to notify',
} as const;
/** Sage never notifies people for someone who could not do so themselves. */
export function mayPing(c: Ctx, role?: string) {
  if (role && !(permsOf(c.g, c.me.id, c.me.roles) & P.MentionEveryone)) throw new Fail('You need the Mention Everyone permission to notify a role.');
}
function compose(c: Ctx, a: Args<typeof CONTENT>): Msg {
  const color = a.color ? Number.parseInt(a.color.replace('#', ''), 16) : COLORS.ok;
  if (Number.isNaN(color) || color > 0xffffff) throw new Fail('Write the colour like #4a7c23.');
  if (a.image && !/^https:\/\/\S+$/.test(a.image)) throw new Fail('The image must be a link that starts with https://.');
  const all = a.ping === c.g.id;
  mayPing(c, a.ping);
  return {
    content: a.ping ? (all ? '@everyone' : `<@&${a.ping}>`) : undefined,
    embeds: [{ title: a.title, description: a.text.replaceAll('\\n', '\n'), color, image: a.image ? { url: a.image } : undefined }],
    allowed_mentions: all ? { parse: ['everyone'] } : { roles: a.ping ? [a.ping] : [] },
  };
}
const seePost = (c: Ctx, a: Args<typeof CONTENT> & { channel?: string }, how: string) => {
  const m = compose(c, a);
  return `**${how} in <#${a.channel ?? c.channel}>**${a.ping ? `, notifying ${m.content === '@everyone' ? 'everyone' : m.content}` : ''}\n${a.title ? `**${plain(a.title)}**\n` : ''}${m.embeds![0].description}`;
};
action('post send', 'admin', 'Post an announcement or embed', { ...CONTENT, channel: 'channel Where; default is here', publish: 'bool Publish it to servers that follow this channel' }, async (c, a) => {
  const channel = a.channel ?? c.channel;
  const { id } = await c.app.send(channel, compose(c, a));
  c.undo.push({ t: 'rest', m: 'DELETE', p: `/channels/${channel}/messages/${id}` });
  if (a.publish) await c.call('POST', `/channels/${channel}/messages/${id}/crosspost`);
  return `Posted in <#${channel}>`;
}, { preview: (c, a) => seePost(c, a, 'Post') });
action('post edit', 'admin', 'Change a message that Sage posted', { message: 'message! Link to the message', ...CONTENT }, async (c, a) => {
  const [channel, id] = a.message.split('/');
  const path = `/channels/${channel}/messages/${id}`;
  const old = await c.app.rest.get(path);
  if (old.author?.id !== c.app.cache.me) throw new Fail('I can only edit my own messages.');
  // Rewording a log entry, or a card that waits for approval, could trick other staff.
  const kept = ['staff.channel', 'staff.admin_channel', 'tickets.log', 'log.mod', 'log.messages', 'log.members', 'log.server', 'log.voice'].some((key) => c.get(key) === channel);
  if (kept || /"(ok|no|undo|edit|decide|formdone):/.test(JSON.stringify(old.components ?? []))) throw new Fail('Logs and cards for staff can’t be edited.');
  const { content = '', embeds } = compose(c, a);
  await c.call('PATCH', path, { content, embeds }, ['PATCH', path, { content: old.content, embeds: old.embeds }]);
  return `Changed a post in <#${channel}>`;
});

/** Reads "18:00" or "2026-12-31 18:00" in the server's time zone. */
export function parseAt(text: string, zone: string, now = Date.now()): number {
  const m = /^(?:(\d{4})-(\d\d?)-(\d\d?)[ T]+)?(\d\d?):(\d\d)$/.exec(text.trim());
  if (!m || Number(m[4]) > 23 || Number(m[5]) > 59) throw new Fail('Write the time like 18:00 or 2026-12-31 18:00.');
  const parts = (at: number) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(at).map((p) => [p.type, Number(p.value)]));
  const local = parts(now);
  const want = Date.UTC(Number(m[1] ?? local.year), Number(m[2] ?? local.month) - 1, Number(m[3] ?? local.day), Number(m[4]), Number(m[5]));
  let at = want;
  // Shift by the zone's offset. Twice, because the offset itself can change near a clock change.
  for (let i = 0; i < 2; i++) {
    const p = parts(at);
    at += want - Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!);
  }
  if (!m[1] && at <= now) at += DAY;
  if (at <= now) throw new Fail('That time has already passed.');
  return at;
}
export const zoneOf = (app: Sage, g: Guild): string => {
  const zone = app.get<string>(g.id, 'time.zone');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return 'UTC';
  }
};
const planned = (c: Ctx, a: { at?: string; in?: number }) => (a.at ? parseAt(a.at, zoneOf(c.app, c.g)) : Date.now() + (a.in ?? 0));

action('post schedule', 'admin', 'Post something later, once or again and again', {
  ...CONTENT, channel: 'channel Where; default is here', at: 'text:20 When, like 18:00 or 2026-12-31 18:00', in: 'time Or how long from now', every: 'time Repeat after this long, at least 10m',
}, (c, a) => {
  if (!a.at && !a.in) throw new Fail('Say when: use "at" or "in".');
  if (a.every && a.every < 10 * MIN) throw new Fail('Posts can repeat every 10 minutes at most.');
  if (c.items('scheduled').length >= 50) throw new Fail('A server can have up to 50 scheduled posts.');
  const due = planned(c, a);
  const id = String(c.db.next(c.g.id, 'scheduled'));
  const channel = a.channel ?? c.channel;
  c.put('scheduled', id, { msg: compose(c, a), channel, every: a.every, title: a.title ?? clip(a.text, 60) });
  c.job('post', id, due);
  return `Scheduled post ${id} for ${when(due, 'f')} in <#${channel}>${a.every ? `, then every ${fmtTime(a.every)}` : ''}`;
}, { preview: (c, a) => `${seePost(c, a, 'Post')}\n-# ${when(planned(c, a), 'f')}${a.every ? `, then every ${fmtTime(a.every)}` : ''}` });
onJob('post', async (app, g, id) => {
  const s = app.db.item<{ msg: Msg; channel: string; every?: number }>(g.id, 'scheduled', id);
  if (!s) return;
  if (g.channels.has(s.channel)) await app.send(s.channel, s.msg);
  if (!s.every || !g.channels.has(s.channel)) return void app.db.drop(g.id, 'scheduled', id);
  return Date.now() + s.every;
});
action('post scheduled', 'moderator', 'Show scheduled posts', {}, (c) =>
  c.items('scheduled').map((s) => {
    const job = c.db.get("SELECT due FROM jobs WHERE guild=? AND kind='post' AND key=?", c.g.id, s.key);
    return `${s.key}. **${plain(s.data.title)}** in <#${s.data.channel}> ${job ? when(job.due) : ''}${s.data.every ? `, every ${fmtTime(s.data.every)}` : ''}`;
  }).join('\n') || 'Nothing is scheduled.', { read: true });
action('post cancel', 'admin', 'Cancel a scheduled post', { id: 'text! Number from the list' }, (c, a) => {
  c.need('scheduled', a.id, 'scheduled post');
  const job = c.db.get("SELECT due FROM jobs WHERE guild=? AND kind='post' AND key=?", c.g.id, a.id);
  if (job) c.undo.push({ t: 'job', kind: 'post', key: a.id, due: job.due });
  c.db.unjob(c.g.id, 'post', a.id);
  c.drop('scheduled', a.id);
  return `Cancelled scheduled post ${a.id}`;
});

interface Sticky {
  msg: Msg;
  last?: string;
}
action('post sticky', 'admin', 'Keep a message at the bottom of a channel', { ...CONTENT, channel: 'channel Where; default is here' }, async (c, a) => {
  const channel = a.channel ?? c.channel;
  const msg = compose(c, { ...a, ping: undefined });
  const { id } = await c.app.send(channel, msg);
  c.put('sticky', channel, { msg, last: id } satisfies Sticky);
  return `That message now stays at the bottom of <#${channel}>`;
}, { preview: (c, a) => seePost(c, { ...a, ping: undefined }, 'Keep at the bottom') });
action('post unstick', 'admin', 'Stop keeping a message at the bottom', { channel: 'channel Where; default is here' }, (c, a) => {
  const channel = a.channel ?? c.channel;
  if (!c.drop('sticky', channel)) throw new Fail(`<#${channel}> has no sticky message.`);
  return `Removed the sticky message from <#${channel}>`;
});
// Moves down a few seconds after people talk, so a busy channel does not see it jump with every message.
onPost(70, ({ app, g, p }) => {
  if (app.db.item(g.id, 'sticky', p.channel) && !app.db.get("SELECT 1 FROM jobs WHERE guild=? AND kind='stick' AND key=?", g.id, p.channel)) app.db.job(g.id, 'stick', p.channel, Date.now() + 8000);
});
onJob('stick', async (app, g, channel) => {
  const s = app.db.item<Sticky>(g.id, 'sticky', channel);
  if (!s || !g.channels.has(channel)) return;
  if (s.last) await app.rest.call('DELETE', `/channels/${channel}/messages/${s.last}`).catch(() => {});
  const { id } = await app.send(channel, s.msg);
  app.db.put(g.id, 'sticky', channel, { ...s, last: id });
});

// --- Automatic clean-up ---

action('clean set', 'admin', 'Delete messages in a channel after some time', { after: 'time! Delete messages older than this, from 10m to 13d', channel: 'channel Where; default is here' }, (c, a) => {
  if (a.after < 10 * MIN || a.after > 13 * DAY) throw new Fail('Choose a time from 10 minutes to 13 days.');
  const id = a.channel ?? c.channel;
  const channel = c.g.channels.get(id);
  if (!channel || !TEXT.includes(channel.type)) throw new Fail('That is not a text channel.');
  c.put('clean', id, a.after);
  c.job('clean', id, Date.now() + MIN);
  return `Messages in <#${id}> are deleted after ${fmtTime(a.after)}. Pinned messages stay.`;
}, { needs: P.ManageMessages });
action('clean stop', 'admin', 'Stop deleting old messages in a channel', { channel: 'channel Where; default is here' }, (c, a) => {
  const id = a.channel ?? c.channel;
  if (!c.drop('clean', id)) throw new Fail(`<#${id}> is not cleaned automatically.`);
  c.db.unjob(c.g.id, 'clean', id);
  c.undo.push({ t: 'job', kind: 'clean', key: id, due: Date.now() + HOUR });
  return `Messages in <#${id}> stay from now on`;
});
onJob('clean', async (app, g, channel) => {
  const after = app.db.item<number>(g.id, 'clean', channel);
  if (!after || !g.channels.has(channel)) return;
  const c = Ctx.auto(app, g, channel);
  c.why = 'Automatic clean-up';
  // Start at the first message that is old enough, using the time inside Discord IDs.
  let before = String((BigInt(Date.now() - after) - 1420070400000n) << 22n);
  for (let page = 0; page < 5; page++) {
    const list: any[] = await app.rest.get(`/channels/${channel}/messages?limit=100&before=${before}`);
    const old = list.filter((m) => !m.pinned && born(m.id) > Date.now() - 14 * DAY + HOUR);
    await removeMessages(c, channel, old.map((m) => m.id));
    if (list.length < 100 || !old.length) break;
    before = list.at(-1).id;
  }
  return Date.now() + Math.max(10 * MIN, after / 6);
});

// --- Reminders ---

action('remind add', 'member', 'Get a reminder', { in: 'time! How long from now', text: 'text!:500 What about' }, (c, a) => {
  const mine = c.db.get("SELECT count(*) AS n FROM jobs WHERE guild=? AND kind='remind' AND key LIKE ?", c.g.id, `${c.me.id} %`)!.n;
  if (mine >= 20) throw new Fail('You can have up to 20 reminders.');
  c.db.job(c.g.id, 'remind', `${c.me.id} ${c.db.next(c.g.id, 'remind')}`, Date.now() + a.in, { text: a.text, channel: c.channel });
  return `I will remind you ${when(Date.now() + a.in)}.`;
}, { noAi: true });
const reminders = (c: Ctx) => c.db.all("SELECT key, due, data FROM jobs WHERE guild=? AND kind='remind' AND key LIKE ? ORDER BY due", c.g.id, `${c.me.id} %`);
action('remind list', 'member', 'Show your reminders', {}, (c) =>
  reminders(c).map((r) => `${r.key.split(' ')[1]}. ${when(r.due)} ${plain(clip(JSON.parse(r.data).text, 100))}`).join('\n') || 'You have no reminders.', { read: true, noAi: true });
action('remind remove', 'member', 'Cancel a reminder', { id: 'int! Number from the list' }, (c, a) => {
  if (!c.db.unjob(c.g.id, 'remind', `${c.me.id} ${a.id}`)) throw new Fail(`You have no reminder ${a.id}.`);
  return `Cancelled reminder ${a.id}.`;
}, { noAi: true });
onJob('remind', async (app, g, key, { text, channel }) => {
  const user = key.split(' ')[0]!;
  const msg = card(plain(text), 'info', [], 'Reminder');
  if (!(await app.dm(user, msg)) && g.channels.has(channel)) await app.send(channel, { ...msg, content: `<@${user}>`, allowed_mentions: { users: [user] } });
});

// --- Activity logs ---

const EVENTS: Record<number, [kind: 'members' | 'server', text: string]> = {
  1: ['server', 'changed the server settings'], 10: ['server', 'created channel'], 11: ['server', 'changed channel'], 12: ['server', 'deleted channel'],
  13: ['server', 'changed permissions of'], 14: ['server', 'changed permissions of'], 15: ['server', 'changed permissions of'],
  20: ['members', 'kicked'], 21: ['members', 'pruned inactive members'], 22: ['members', 'banned'], 23: ['members', 'unbanned'], 24: ['members', 'changed'], 25: ['members', 'changed roles of'],
  28: ['server', 'added the bot'], 30: ['server', 'created role'], 31: ['server', 'changed role'], 32: ['server', 'deleted role'],
  40: ['server', 'created an invite'], 42: ['server', 'deleted an invite'], 50: ['server', 'created a webhook'], 51: ['server', 'changed a webhook'], 52: ['server', 'deleted a webhook'],
  60: ['server', 'added an emoji'], 62: ['server', 'deleted an emoji'], 80: ['server', 'added an integration'], 82: ['server', 'removed an integration'],
};
function logAudit(app: Sage, g: Guild, d: any) {
  const event = EVENTS[d.action_type];
  if (!event || !d.user_id || d.user_id === app.cache.me) return;
  const t: number = d.action_type;
  const change = (key: string) => d.changes?.find((x: any) => x.key === key);
  const name = plain(String(change('name')?.old_value ?? change('name')?.new_value ?? ''));
  const target = (t >= 20 && t <= 28 && t !== 21) ? `<@${d.target_id}>` : t >= 10 && t <= 15 ? (t === 12 ? `**#${name}**` : `<#${d.target_id}>`) : t >= 30 && t <= 32 ? (t === 32 ? `**@${name}**` : `<@&${d.target_id}>`) : '';
  const roles = (key: string, sign: string) => (change(key)?.new_value ?? []).map((r: any) => `${sign}<@&${r.id}>`).join(' ');
  const extra = [
    roles('$add', '+'), roles('$remove', '−'),
    ...(d.changes ?? []).filter((x: any) => ['name', 'nick', 'topic', 'rate_limit_per_user', 'communication_disabled_until'].includes(x.key) && t !== 12 && t !== 32)
      .map((x: any) => `${x.key.replaceAll('_', ' ')}: ${plain(clip(String(x.old_value ?? 'none'), 80))} → ${plain(clip(String(x.new_value ?? 'none'), 80))}`),
    d.reason ? `Reason: ${plain(d.reason)}` : '',
  ].filter(Boolean).join('\n');
  app.note(g, event[0], `<@${d.user_id}> ${event[1]} ${target}${extra ? `\n${extra}` : ''}`, [12, 20, 22, 32].includes(t) ? 'warn' : 'info');
}

onStart((app) => {
  app.on('GUILD_MEMBER_ADD', (g, d) => welcome(app, g, d));
  app.on('GUILD_MEMBER_UPDATE', (g, d) => remember(app, g, d.user.id, d.roles));
  app.on('GUILD_MEMBER_REMOVE', async (g, d) => {
    app.note(g, 'members', `**${plain(d.user.username)}** (<@${d.user.id}>) left`);
    const channel = app.get<string | null>(g.id, 'goodbye.channel');
    if (channel && !d.user.bot && !raiding(app, g)) await app.send(channel, { content: fill(app.get(g.id, 'goodbye.text'), words(g, d.user)) });
  });
  app.on('MESSAGE_REACTION_ADD', (g, d) => reacted(app, g, d, true));
  app.on('MESSAGE_REACTION_REMOVE', (g, d) => reacted(app, g, d, false));
  app.on('GUILD_AUDIT_LOG_ENTRY_CREATE', (g, d) => logAudit(app, g, d));
  app.on('VOICE_STATE_UPDATE', async (g, d) => {
    if (d.was === d.channel_id || d.member?.user?.bot) return;
    app.note(g, 'voice', `<@${d.user_id}> ${!d.was ? `joined <#${d.channel_id}>` : !d.channel_id ? `left <#${d.was}>` : `moved from <#${d.was}> to <#${d.channel_id}>`}`);
    const role = app.get<string | null>(g.id, 'roles.voice');
    if (!role || !!d.was === !!d.channel_id) return;
    const c = Ctx.auto(app, g);
    c.role(role, true);
    await c.call(d.channel_id ? 'PUT' : 'DELETE', `/guilds/${g.id}/members/${d.user_id}/roles/${role}`);
  });
  app.on('CHANNEL_DELETE', (g, d) => {
    for (const kind of ['sticky', 'clean', 'lock']) app.db.drop(g.id, kind, d.id);
  });
});
