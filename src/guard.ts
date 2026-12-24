// Protection against raids, hacked members, rogue staff and new throwaway accounts, plus server snapshots.
import { gunzipSync, gzipSync } from 'node:zlib';
import { action, Ctx, offer, record } from './actions.ts';
import { DANGEROUS, P, rank, toMember, type Guild } from './discord.ts';
import { hosts, scam } from './filters.ts';
import { imagePrint, knownPrint, type Print } from './images.ts';
import { onButton, onForm, onMenu, type Press } from './interact.ts';
import { onJob } from './jobs.ts';
import { onPost } from './messages.ts';
import { punish, removeMessages } from './moderation.ts';
import { card, onStart, setting, type Post, type Sage } from './sage.ts';
import { born, clip, count, DAY, Fail, fmtTime, HOUR, log, MIN, plain, when } from './util.ts';

setting('raid.joins', 'int:0-500 Joins within raid.within that count as a raid; 0 turns this off', 10);
setting('raid.within', 'time How close together those joins are', 30_000);
setting('raid.action', 'pick:alert|pause|kick During a raid: only alert staff, pause invites, or also kick new joiners', 'pause');
setting('join.min_age', 'time Youngest account allowed to join without a check');
setting('join.action', 'pick:alert|timeout|kick What happens to accounts younger than join.min_age', 'alert');
setting('rescue.on', 'bool Pause accounts that look hacked instead of punishing them', true);
setting('guard.limit', 'int:0-50 Channel or role deletions, kicks and bans one staff member may do per minute; 0 turns this off', 8, 3);
setting('guard.trusted', 'users People whose actions are never counted, besides the owner', [], 3);

// --- Hacked members ---

const STEPS = `Your account sent scam messages, which usually means someone else has access to it. You are not in trouble. To fix it:
1. Change your Discord password. This signs out everyone who is using your account.
2. Turn on two-factor authentication in User Settings → My Account.
3. Remove anything you don't recognise in User Settings → Authorized Apps.
4. If you ran a file or "game" someone sent you, scan your computer before you sign in again.
When you're done, press the button below and a moderator will give you access again.`;

/** Someone who has been around for a while is more likely hacked than a spammer. */
const settled = (app: Sage, g: Guild, raw: any, user: string) =>
  Date.now() - Date.parse(raw.member?.joined_at ?? '') > 7 * DAY &&
  !app.db.get("SELECT 1 FROM cases WHERE guild=? AND user=? AND state='active' AND source!='rescue' AND created>?", g.id, user, Date.now() - 90 * DAY);

const rescued = new Map<string, number>();

onPost(10, async ({ app, g, p, raw, seen, staff, edited }) => {
  if (edited || !app.get<boolean>(g.id, 'rescue.on')) return false;
  const risky = hosts(p.text).length > 0 || !!p.meta.f || !!p.meta.e;
  if (!risky) return false;
  const last = seen.at(-1)!;
  const channels = new Set(seen.filter((s) => s.key === last.key && p.at - s.at < 2 * MIN).map((s) => s.channel)).size;
  const trick = scam(p.text, p.meta);
  let why = channels >= 3 ? `the same message in ${channels} channels` : trick && (channels >= 2 || p.meta.e) ? trick : undefined;
  if (!why && p.meta.f && !staff && (await knownPrint(app, g, raw.attachments))) why = 'a known scam image';
  if (!why) return false;
  if (staff || settled(app, g, raw, p.user)) {
    await rescue(app, g, p, why, staff, raw.attachments);
    return true;
  }
  if (why !== 'a known scam image') return false; // new accounts are the filters' business
  const c = Ctx.auto(app, g, p.channel);
  await removeMessages(c, p.channel, [p.id]).catch(() => {});
  const { text } = await punish(c, { user: p.user, action: 'timeout', ms: DAY, reason: 'Posted a known scam image', source: 'filter', channel: p.channel });
  record(c, 'image', text);
  return true;
});

async function rescue(app: Sage, g: Guild, p: Post, why: string, staff: boolean, attachments: any[] = []) {
  const c = Ctx.auto(app, g, p.channel);
  const wave = new Map<string, string[]>([[p.channel, [p.id]]]);
  for (const r of app.db.all('SELECT id, channel, text, meta FROM messages WHERE guild=? AND user=? AND created>? AND id!=?', g.id, p.user, Date.now() - 10 * MIN, p.id))
    if (hosts(r.text).length || r.meta.includes('"f"') || r.meta.includes('"e"')) wave.set(r.channel, [...(wave.get(r.channel) ?? []), r.id]);
  for (const [channel, ids] of wave) await removeMessages(c, channel, ids).catch((e) => log('warn', `clean-up: ${e.message}`));
  const removed = [...wave.values()].flat().length;

  const key = `${g.id} ${p.user}`;
  if ((rescued.get(key) ?? 0) > Date.now() - MIN) return; // the rest of a wave that is already handled
  rescued.set(key, Date.now());
  if (rescued.size > 500) rescued.clear();

  if (staff) {
    c.target = p.user;
    record(c, 'rescue', `Deleted ${count(removed, 'message')} from <@${p.user}>, whose account looks hacked: ${why}`);
    await app.alert(g, card(`<@${p.user}> is staff and their account looks hacked: **${why}**.\nI deleted ${count(removed, 'message')} but I never act against staff on my own. Consider removing their roles until they confirm it is them.`, 'bad', [], 'Staff account may be hacked'), true)
      ?? await app.dm(g.owner, card(`<@${p.user}> is staff in **${plain(g.name)}** and their account looks hacked: ${why}.`, 'bad'));
    return;
  }
  const done = await punish(c, { user: p.user, action: 'timeout', ms: 28 * DAY - MIN, reason: `Account looks hacked: ${why}`, source: 'rescue', evidence: p.text, channel: p.channel, quiet: true });
  const prints = (await Promise.all(attachments.slice(0, 4).map(imagePrint))).filter((x): x is Print => !!x);
  for (const print of prints) c.put('print', String(app.db.next(g.id, 'print')), { ...print, case: done.id });
  const told = await app.dm(p.user, card(STEPS, 'warn', [{ id: `safe:${g.id}`, label: 'I have secured my account', look: 'good' }], `Your access to ${plain(g.name)} is paused`));
  const id = record(c, 'rescue', `Paused <@${p.user}>: ${why} · case ${done.id}`);
  await app.alert(g, card(
    `<@${p.user}> has been here for a while and suddenly sent **${why}**. I paused their account and deleted ${count(removed, 'message')}. They were not banned.\n${told ? 'I sent them recovery steps.' : 'Their direct messages are closed, so I could not send them recovery steps.'}`,
    'warn', [offer(app, g, [{ name: 'restore', args: { who: p.user } }], 'Restore access', 'good'), { id: `undo:${id}`, label: 'False alarm' }], 'Member may be hacked',
  ));
}

onButton('safe', async (i, guild) => {
  const g = i.app.cache.guilds.get(guild!);
  const open = g && i.app.db.get("SELECT id FROM cases WHERE guild=? AND user=? AND source='rescue' AND state='active' ORDER BY id DESC", g.id, i.user);
  if (!g || !open) return i.say('Your access is not paused.');
  if (i.app.db.item(g.id, 'secured', i.user)) return i.say('Staff already know. They will get to it.');
  i.app.db.put(g.id, 'secured', i.user, open.id);
  await i.app.alert(g, card(`<@${i.user}> says their account is secure again (case ${open.id}). Check that it is really them before you restore access.`, 'info', [offer(i.app, g, [{ name: 'restore', args: { who: i.user } }], 'Restore access', 'good')]));
  return i.say('Thank you. A moderator will check and give you access again.');
});

action('restore', 'moderator', 'Give a rescued member their access back', { who: 'user! Member' }, async (c, a) => {
  const member = await c.target_(a.who, 'restore');
  if (!member) throw new Fail('They are no longer in this server.');
  const path = `/guilds/${c.g.id}/members/${a.who}`;
  await c.call('PATCH', path, { communication_disabled_until: null }, ['PATCH', path, { communication_disabled_until: member.until > Date.now() ? new Date(member.until).toISOString() : null }]);
  c.db.run("UPDATE cases SET state='closed' WHERE guild=? AND user=? AND source='rescue' AND state='active'", c.g.id, a.who);
  c.db.drop(c.g.id, 'secured', a.who);
  await c.app.dm(a.who, card(`You have access to **${plain(c.g.name)}** again. Welcome back.`, 'ok'));
  return `Restored access for <@${a.who}>`;
}, { needs: P.Moderate });

onMenu('Block these images', 'message', 1, async (i, id) => {
  await i.wait();
  const found: any[] = i.raw.data.resolved?.messages?.[id]?.attachments ?? [];
  const prints = (await Promise.all(found.slice(0, 4).map(imagePrint))).filter((x): x is Print => !!x);
  if (!prints.length) throw new Fail('I found no image there that I can recognise again.');
  const c = i.ctx();
  for (const print of prints) c.put('print', String(c.db.next(c.g.id, 'print')), print);
  const log = record(c, 'image', `Blocked ${count(prints.length, 'image')}, even if resized or slightly changed`);
  await i.say(card(`Blocked ${count(prints.length, 'image')}. I keep only a fingerprint, never the picture.`, 'ok', [{ id: `undo:${log}`, label: 'Undo' }]));
});
action('image list', 'moderator', 'Show blocked image fingerprints', {}, (c) =>
  c.items<Print>('print').map((x) => `${x.key}. added ${when(x.created)}${x.data.case ? ` from case ${x.data.case}` : ''}`).join('\n') || 'No images are blocked. Right-click a message and choose Apps → Block these images.', { read: true });
action('image unblock', 'moderator', 'Allow a blocked image again', { id: 'text! Number from the list' }, (c, a) => {
  c.need('print', a.id, 'image');
  c.drop('print', a.id);
  return `Unblocked image ${a.id}`;
});

// --- Raids and new accounts ---

interface Raid {
  until: number;
  users: string[];
}
const joins = new Map<string, { at: number; id: string }[]>();

async function onJoin(app: Sage, g: Guild, d: any) {
  const member = toMember(d);
  const age = Date.now() - born(member.id);
  app.note(g, 'members', `<@${member.id}> joined · account made ${when(born(member.id))}${age < 7 * DAY ? ' ⚠️ new account' : ''}`);
  if (member.bot) return;

  const limit = app.get<number>(g.id, 'raid.joins');
  const within = app.get<number>(g.id, 'raid.within');
  const list = [...(joins.get(g.id) ?? []).filter((j) => Date.now() - j.at < within), { at: Date.now(), id: member.id }].slice(-500);
  joins.set(g.id, list);
  const mode = app.get<string>(g.id, 'raid.action');
  const raid = app.db.item<Raid>(g.id, 'raid', 'now');
  if (raid && raid.until > Date.now()) {
    app.db.put(g.id, 'raid', 'now', { ...raid, users: [...raid.users, member.id].slice(-1000) });
    if (mode === 'kick') await app.rest.call('DELETE', `/guilds/${g.id}/members/${member.id}`, undefined, 'Joined during a raid');
    return;
  }
  if (limit && list.length >= limit) return startRaid(app, g, list.map((j) => j.id), mode);

  const min = app.get<number | null>(g.id, 'join.min_age');
  if (!min || age >= min) return;
  const what = app.get<string>(g.id, 'join.action');
  if (what === 'alert') {
    await app.alert(g, card(`<@${member.id}> joined with an account made ${when(born(member.id))}.`, 'warn', [offer(app, g, [{ name: 'kick', args: { who: member.id, why: 'Account too new' } }], 'Kick'), offer(app, g, [], 'Ignore')]));
    return;
  }
  const c = Ctx.auto(app, g);
  const { text } = await punish(c, { user: member.id, action: what as 'kick' | 'timeout', ms: what === 'timeout' ? Math.min(min - age, 28 * DAY) : undefined, reason: `Accounts must be at least ${fmtTime(min)} old to join`, source: 'filter' });
  record(c, 'join check', text);
}

async function startRaid(app: Sage, g: Guild, users: string[], mode: string) {
  const c = Ctx.auto(app, g);
  const until = Date.now() + HOUR;
  app.db.put(g.id, 'raid', 'now', { until, users } satisfies Raid);
  let paused = false;
  if (mode !== 'alert') {
    try {
      await c.call('PUT', `/guilds/${g.id}/incident-actions`, { invites_disabled_until: new Date(until).toISOString() }, ['PUT', `/guilds/${g.id}/incident-actions`, { invites_disabled_until: null }]);
      paused = true;
    } catch (error) {
      log('warn', `could not pause invites: ${(error as Error).message}`);
    }
  }
  record(c, 'raid', `Raid detected: ${count(users.length, 'account')} joined within ${fmtTime(app.get(g.id, 'raid.within'))}${paused ? '. Invites are paused for 1 hour' : ''}`);
  await app.alert(g, card(
    `**${count(users.length, 'account')}** joined within ${fmtTime(app.get(g.id, 'raid.within'))}.${paused ? ` Invites are paused until ${when(until, 't')}.` : ''}${mode === 'kick' ? ' I kick everyone else who joins until then.' : ''}\nLatest: ${users.slice(-10).map((id) => `<@${id}>`).join(' ')}`,
    'bad', [offer(app, g, [{ name: 'raid ban', args: {} }], 'Ban everyone who joined', 'bad'), offer(app, g, [{ name: 'raid end', args: {} }], 'It’s fine, end this')], 'Possible raid',
  ));
}

action('raid ban', 'admin', 'Ban every account that joined during the current raid', {}, async (c) => {
  const raid = c.item<Raid>('raid', 'now');
  if (!raid?.users.length) throw new Fail('There is no raid to clean up.');
  const users: string[] = [];
  for (const id of raid.users) {
    const m = await c.app.member(c.g, id);
    // Anyone staff has given a role since then clearly belongs here.
    if (!m || !m.roles.length) users.push(id);
  }
  let done = 0;
  for (let i = 0; i < users.length; i += 200) {
    const { banned_users: banned = [] } = await c.call('POST', `/guilds/${c.g.id}/bulk-ban`, { user_ids: users.slice(i, i + 200), delete_message_seconds: 3600 });
    done += banned.length;
    for (const id of banned) c.undo.push({ t: 'rest', m: 'DELETE', p: `/guilds/${c.g.id}/bans/${id}` });
  }
  c.db.put(c.g.id, 'raid', 'now', { ...raid, users: [] });
  return `Banned ${count(done, 'account')} that joined during the raid`;
}, { needs: P.Ban | P.ManageGuild, confirm: true, preview: (c) => `**Ban ${count(c.item<Raid>('raid', 'now')?.users.length ?? 0, 'account')}** that joined during the raid. Anyone who has a role by now is left alone.` });
action('raid end', 'moderator', 'End raid mode and open invites again', {}, async (c) => {
  if (!c.item('raid', 'now')) throw new Fail('There is no raid right now.');
  c.db.drop(c.g.id, 'raid', 'now');
  joins.delete(c.g.id);
  await c.app.rest.call('PUT', `/guilds/${c.g.id}/incident-actions`, { invites_disabled_until: null }).catch(() => {});
  return 'Ended raid mode. Invites work again.';
});

// --- Verification ---

interface Verify {
  role: string;
  question?: string;
  answer?: string;
}
const tries = new Map<string, number[]>();

action('verify', 'admin', 'Post a button that gives members a role when they verify', {
  role: 'role! Role that verified members get', channel: 'channel Where; default is here', question: 'text:45 Ask this first', answer: 'text:100 Accepted answers, separated by commas',
}, async (c, a) => {
  c.role(a.role, true);
  if (!!a.question !== !!a.answer) throw new Fail('A question needs an answer, and an answer needs a question.');
  const channel = a.channel ?? c.channel;
  const { id } = await c.app.send(channel, card('Press the button to get access to the server.', 'ok', [{ id: 'verify', label: 'Verify', look: 'good' }], 'Welcome'));
  c.undo.push({ t: 'rest', m: 'DELETE', p: `/channels/${channel}/messages/${id}` });
  c.put('verify', 'panel', { role: a.role, question: a.question, answer: a.answer } satisfies Verify);
  return `Members can now verify in <#${channel}> to get <@&${a.role}>`;
}, { needs: P.ManageRoles });

async function verified(i: Press, v: Verify) {
  const c = Ctx.auto(i.app, i.g!);
  c.role(v.role, true);
  await c.call('PUT', `/guilds/${c.g.id}/members/${i.user}/roles/${v.role}`);
  await i.say(card('You’re in. Welcome!', 'ok'));
}
const panel = (i: Press) => {
  const v = i.g && i.app.db.item<Verify>(i.g.id, 'verify', 'panel');
  if (!v) throw new Fail('Verification is not set up here any more.');
  return v;
};
onButton('verify', async (i) => {
  const v = panel(i);
  if (v.question) return i.form('verify', 'Verify', [{ id: 'answer', label: v.question }]);
  return verified(i, v);
});
onForm('verify', async (i) => {
  const v = panel(i);
  const key = `${i.g!.id} ${i.user}`;
  const past = (tries.get(key) ?? []).filter((t) => t > Date.now() - 10 * MIN);
  if (past.length >= 5) throw new Fail('Too many tries. Wait ten minutes.');
  tries.set(key, [...past, Date.now()]);
  if (tries.size > 1000) tries.clear();
  const right = v.answer!.toLowerCase().split(',').map((x) => x.trim());
  if (!right.includes(i.field('answer').toLowerCase())) throw new Fail('That is not the right answer. Try again.');
  return verified(i, v);
});

// --- Rogue staff ---

/** Audit log events that can wreck a server, and how much each counts. */
const HARM: Record<number, number> = { 12: 1, 20: 1, 21: 10, 22: 1, 32: 1, 50: 1 };
const harm = new Map<string, number[]>();

async function onAudit(app: Sage, g: Guild, d: any) {
  const who: string | undefined = d.user_id;
  if (!who || who === app.cache.me) return;
  // Giving everyone staff powers is never right.
  if (d.action_type === 31 && d.target_id === g.id && who !== g.owner) {
    const change = d.changes?.find((x: any) => x.key === 'permissions');
    if (change && BigInt(change.new_value) & ~BigInt(change.old_value) & (DANGEROUS & ~P.MentionEveryone)) {
      const c = Ctx.auto(app, g);
      c.undoLevel = 3;
      await c.call('PATCH', `/guilds/${g.id}/roles/${g.id}`, { permissions: change.old_value }, ['PATCH', `/guilds/${g.id}/roles/${g.id}`, { permissions: change.new_value }]);
      const id = record(c, 'guard', `<@${who}> gave everyone staff permissions. I put it back.`);
      await tellOwner(app, g, `<@${who}> gave **everyone** staff permissions in **${plain(g.name)}**. I put it back.`, id);
    }
    return;
  }
  const limit = app.get<number>(g.id, 'guard.limit');
  const cost = HARM[d.action_type];
  if (!cost || !limit || who === g.owner || app.get<string[]>(g.id, 'guard.trusted').includes(who)) return;
  const key = `${g.id} ${who}`;
  const list = [...(harm.get(key) ?? []).filter((t) => t > Date.now() - MIN), ...Array<number>(cost).fill(Date.now())];
  harm.set(key, list);
  if (harm.size > 500) harm.clear();
  if (list.length <= limit) return;
  harm.delete(key);

  const member = await app.member(g, who);
  if (!member) return;
  const c = Ctx.auto(app, g);
  c.target = who;
  c.undoLevel = 3;
  const what = `${list.length} deletions, kicks or bans within a minute`;
  if (rank(g, who, member.roles) >= app.rank(g)) {
    await tellOwner(app, g, `<@${who}> did ${what} in **${plain(g.name)}**. Their role is above mine, so I can't stop them. **Act now.**`);
    return;
  }
  const path = `/guilds/${g.id}/members/${who}`;
  if (member.bot) await c.call('DELETE', path);
  else {
    const safe = member.roles.filter((id) => !((g.roles.get(id)?.perms ?? 0n) & DANGEROUS));
    await c.call('PATCH', path, { roles: safe }, ['PATCH', path, { roles: member.roles }]);
  }
  const id = record(c, 'guard', `${member.bot ? 'Removed the bot' : 'Took all staff roles from'} <@${who}> after ${what}`);
  await tellOwner(app, g, `<@${who}> did ${what} in **${plain(g.name)}**. ${member.bot ? 'It is a bot, so I removed it.' : 'I took away their staff roles.'} Only you can undo this. Use \`/snapshot restore\` to bring back deleted channels and roles.`, member.bot ? undefined : id);
}
async function tellOwner(app: Sage, g: Guild, text: string, undoId?: number) {
  const msg = card(text, 'bad', undoId ? [{ id: `undo:${undoId}`, label: 'Undo' }] : [], 'Rogue staff protection');
  await app.alert(g, msg, true);
  await app.dm(g.owner, card(text, 'bad', [], 'Rogue staff protection'));
}

// --- Snapshots ---

interface Snapshot {
  roles: any[];
  channels: any[];
}
const pack = (s: Snapshot) => gzipSync(JSON.stringify(s)).toString('base64');
const unpack = (s: string): Snapshot => JSON.parse(gunzipSync(Buffer.from(s, 'base64')).toString());

async function snapshot(app: Sage, g: Guild): Promise<string> {
  const [roles, channels] = await Promise.all([app.rest.get<any[]>(`/guilds/${g.id}/roles`), app.rest.get<any[]>(`/guilds/${g.id}/channels`)]);
  const keep = (from: any, keys: string) => Object.fromEntries(keys.split(' ').filter((k) => from[k] !== undefined && from[k] !== null).map((k) => [k, from[k]]));
  const key = String(app.db.next(g.id, 'snapshot'));
  app.db.put(g.id, 'snapshot', key, pack({
    roles: roles.filter((r) => !r.managed).map((r) => keep(r, 'id name permissions color hoist mentionable position')),
    channels: channels.map((c) => keep(c, 'id name type topic nsfw parent_id position permission_overwrites rate_limit_per_user bitrate user_limit')),
  }));
  for (const old of app.db.items(g.id, 'snapshot').slice(0, -7)) app.db.drop(g.id, 'snapshot', old.key);
  return key;
}
onJob('snapshot', async (app, g) => {
  await snapshot(app, g);
  return Date.now() + DAY;
});

action('snapshot take', 'admin', 'Save the server’s roles and channels now', {}, async (c) => `Saved snapshot ${await snapshot(c.app, c.g)}`);
action('snapshot list', 'admin', 'Show saved snapshots', {}, (c) =>
  c.items<string>('snapshot').reverse().map((x) => `**${x.key}** ${when(x.created, 'f')}`).join('\n') || 'No snapshots yet. I save one every day.', { read: true });

const missing = (c: Ctx, id?: string) => {
  const found = id ? c.need<string>('snapshot', id) : c.items<string>('snapshot').at(-1)?.data;
  if (!found) throw new Fail('There are no snapshots yet.');
  const s = unpack(found);
  return { s, roles: s.roles.filter((r) => !c.g.roles.has(r.id)), channels: s.channels.filter((x) => !c.g.channels.has(x.id)) };
};
action('snapshot restore', 'owner', 'Bring back deleted roles and channels', { id: 'text Snapshot number; default is the latest' }, async (c, a) => {
  const { roles, channels } = missing(c, a.id);
  const ids = new Map<string, string>();
  for (const { id, position, ...role } of roles.sort((x, y) => x.position - y.position)) {
    const made = await c.call('POST', `/guilds/${c.g.id}/roles`, role);
    ids.set(id, made.id);
    c.undo.push({ t: 'rest', m: 'DELETE', p: `/guilds/${c.g.id}/roles/${made.id}` });
    // A restored staff role must not sit below roles that could hand it out.
    await c.call('PATCH', `/guilds/${c.g.id}/roles`, [{ id: made.id, position: Math.min(position, c.app.rank(c.g) - 1) }]).catch(() => {});
  }
  // Categories first, so channels can go back inside them.
  for (const { id, parent_id, permission_overwrites = [], ...channel } of channels.sort((x, y) => Number(y.type === 4) - Number(x.type === 4))) {
    const parent = ids.get(parent_id) ?? (c.g.channels.has(parent_id) ? parent_id : undefined);
    const over = permission_overwrites.map((o: any) => ({ ...o, id: ids.get(o.id) ?? o.id })).filter((o: any) => Number(o.type) === 1 || c.g.roles.has(o.id) || [...ids.values()].includes(o.id));
    const made = await c.call('POST', `/guilds/${c.g.id}/channels`, { ...channel, parent_id: parent, permission_overwrites: over });
    ids.set(id, made.id);
    c.undo.push({ t: 'rest', m: 'DELETE', p: `/channels/${made.id}` });
  }
  return `Brought back ${count(roles.length, 'role')} and ${count(channels.length, 'channel')}. Messages and who had each role can’t be recovered.`;
}, {
  needs: P.ManageChannels | P.ManageRoles, confirm: true,
  preview: (c, a) => {
    const { roles, channels } = missing(c, a.id);
    if (!roles.length && !channels.length) throw new Fail('Nothing from that snapshot is missing.');
    return `**Bring back ${count(roles.length, 'role')} and ${count(channels.length, 'channel')}**\n${clip([...roles.map((r) => `@${plain(r.name)}`), ...channels.map((x) => `#${plain(x.name)}`)].join(', '), 1500)}\nNothing that exists now is changed.`;
  },
});

onStart((app) => {
  app.on('GUILD_MEMBER_ADD', (g, d) => onJoin(app, g, d));
  app.on('GUILD_AUDIT_LOG_ENTRY_CREATE', (g, d) => onAudit(app, g, d));
  app.on('GUILD_CREATE', (g) => {
    if (!app.db.get("SELECT 1 FROM jobs WHERE guild=? AND kind='snapshot'", g.id)) app.db.job(g.id, 'snapshot', 'daily', Date.now() + 5 * MIN);
  });
});
