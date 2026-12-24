// Warnings, timeouts, kicks, bans, cases and channel control.
import { ACTIONS, action, Ctx, offer, onCaseUndone, undo, type Undo } from './actions.ts';
import { DiscordError, P, permsIn, type Channel, type Overwrite } from './discord.ts';
import { onMenu } from './interact.ts';
import { onJob } from './jobs.ts';
import { card, setting, type Button } from './sage.ts';
import { clip, count, DAY, Fail, fmtTime, hidden, HOUR, normal, parseTime, plain, when } from './util.ts';

setting('cases.dm', 'bool Tell members privately why they were warned, timed out, kicked or banned', true);
setting('appeals.on', 'bool Let members appeal', true);

export type Punishment = 'warn' | 'timeout' | 'kick' | 'ban' | 'softban';
export type Source = 'staff' | 'filter' | 'ai' | 'escalation' | 'rescue';
interface Order {
  user: string;
  action: Punishment;
  reason: string;
  ms?: number;
  source?: Source;
  /** The rule or filter that was broken. */
  rule?: string;
  evidence?: string;
  channel?: string;
  /** The AI verdict behind this, so an appeal can correct it. */
  verdict?: number;
  /** Days of messages to delete with a ban. */
  days?: number;
  /** Skips the direct message, when the caller sends its own. */
  quiet?: boolean;
}

const DONE: Record<Punishment, string> = { warn: 'Warned', timeout: 'Timed out', kick: 'Kicked', ban: 'Banned', softban: 'Softbanned' };
const MAX_TIMEOUT = 28 * DAY;

/** The only way anyone gets punished, whoever or whatever decided it. */
export async function punish(c: Ctx, o: Order): Promise<{ id: number; text: string }> {
  const source = o.source ?? 'staff';
  const removes = o.action === 'kick' || o.action === 'ban' || o.action === 'softban';
  if (source === 'ai' && removes) throw new Error('AI may never kick or ban');
  if (o.action === 'timeout' && (!o.ms || o.ms > MAX_TIMEOUT)) throw new Fail('A timeout can last up to 28 days.');

  const member = await c.target_(o.user, o.action);
  if (!member && o.action !== 'ban' && o.action !== 'softban') throw new Fail(`<@${o.user}> is not in this server.`);
  const reason = clip(o.reason || 'No reason given', 500);
  c.why = reason;
  const id = c.db.next(c.g.id, 'case');
  const path = `/guilds/${c.g.id}/members/${o.user}`;
  const ban = `/guilds/${c.g.id}/bans/${o.user}`;

  const tell = async () => {
    if (o.quiet || !member || member.bot || !c.get<boolean>('cases.dm')) return true;
    const buttons: Button[] = c.get<boolean>('appeals.on') ? [{ id: `appeal:${c.g.id}:${id}`, label: 'Appeal' }] : [];
    return c.app.dm(o.user, card(
      `**Reason:** ${plain(reason)}${o.rule ? `\n**Rule:** ${plain(clip(o.rule, 300))}` : ''}${o.ms ? `\n**Lasts:** ${fmtTime(o.ms)}` : ''}\n-# Case ${id}`,
      removes ? 'bad' : 'warn', buttons, `${DONE[o.action]} in ${plain(c.g.name)}`,
    ));
  };

  // After a kick or ban Sage can no longer reach the member, so those are explained first.
  let told = removes ? await tell() : true;
  if (o.action === 'timeout') {
    const until = Date.now() + o.ms!;
    const before = member!.until > Date.now() ? new Date(member!.until).toISOString() : null;
    await c.call('PATCH', path, { communication_disabled_until: new Date(until).toISOString() }, ['PATCH', path, { communication_disabled_until: before }]);
  } else if (o.action === 'kick') await c.call('DELETE', path);
  else if (removes) {
    await c.call('PUT', ban, { delete_message_seconds: (o.days ?? (o.action === 'softban' ? 1 : 0)) * 86400 }, o.action === 'ban' ? ['DELETE', ban] : undefined);
    if (o.action === 'softban') await c.call('DELETE', ban);
    else if (o.ms) c.job('unban', o.user, Date.now() + o.ms, { id });
    else c.db.unjob(c.g.id, 'unban', o.user); // a permanent ban replaces a temporary one
  }

  c.db.run(
    'INSERT INTO cases(guild,id,user,staff,action,reason,rule,source,evidence,channel,ms,verdict,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    c.g.id, id, o.user, c.me.id, o.action, reason, o.rule ?? null, source, o.evidence ? clip(o.evidence, 1000) : null,
    o.channel ?? null, o.ms ?? null, o.verdict ?? null, Date.now(),
  );
  c.db.run('INSERT INTO cases_text(text,guild,id) VALUES(?,?,?)', `${o.rule ?? ''} ${reason} ${o.evidence ?? ''}`, c.g.id, id);
  c.undo.push({ t: 'case', id });
  if (!removes) told = await tell();

  let text = `${DONE[o.action]} <@${o.user}>${o.ms ? ` for ${fmtTime(o.ms)}` : ''} · case ${id}\nReason: ${plain(reason)}`;
  if (!told) text += '\n-# I could not message them about it.';
  if (source === 'staff') text += await compare(c, id, o, reason);
  if (o.action === 'warn') text += await escalate(c, o.user, source);
  return { id, text };
}

/** How harsh a case is, to compare it with others. */
const weight = (row: { action: string; ms?: number | null }) =>
  ({ warn: 1, timeout: (row.ms ?? 0) >= DAY ? 3 : 2, kick: 4, softban: 4, ban: 5 })[row.action] ?? 0;
const label = (row: any) => `${row.action}${row.ms ? ` ${fmtTime(row.ms)}` : ''}`;

const COMMON = new Set('the and for with was were are you that this from have has not but our your their they them given reason member user after about into just'.split(' '));
const wordsOf = (text: string) => [...new Set(normal(text).match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !COMMON.has(w));

/** Past cases about the same kind of behaviour, most alike first. */
export function similar(c: Ctx, text: string, rule: string | undefined, not = 0): any[] {
  const words = wordsOf(`${rule ?? ''} ${text}`).slice(0, 16);
  if (!words.length) return [];
  const found = c.db.all(
    `SELECT cases.*, cases_text.text FROM cases_text JOIN cases ON cases.guild=cases_text.guild AND cases.id=cases_text.id
     WHERE cases_text MATCH ? AND cases_text.guild=? AND cases.state!='undone' AND cases.id!=? ORDER BY bm25(cases_text) LIMIT 12`,
    words.map((w) => `"${w}"`).join(' OR '), c.g.id, not,
  );
  return found.filter((row) => (rule && row.rule === rule) || wordsOf(row.text).filter((w) => words.includes(w)).length >= 2).slice(0, 5);
}

/** Cites earlier decisions, and quietly tells admins when like cases were treated very differently. */
async function compare(c: Ctx, id: number, o: Order, reason: string): Promise<string> {
  const past = similar(c, `${reason} ${o.evidence ?? ''}`, o.rule, id);
  if (!past.length) return '';
  const line = past.map((p) => `case ${p.id} (${label(p)})`).join(', ');
  const middle = past.map(weight).sort((a, b) => a - b)[Math.floor(past.length / 2)]!;
  if (past.length >= 3 && Math.abs(weight(o) - middle) >= 2 && c.get('staff.admin_channel'))
    await c.app.alert(c.g, card(
      `Case ${id} by <@${c.me.id}> was a **${label(o)}**. Similar cases usually ended differently: ${line}.\nReason given: ${plain(clip(reason, 300))}\n-# This is only a note. There may be a good reason for the difference.`,
      'warn', [], 'Similar cases, different outcome',
    ), true);
  return `\n-# Similar: ${line}`;
}

interface Escalation {
  warns: number;
  within: number;
  action: 'timeout' | 'kick' | 'ban';
  ms?: number;
}
async function escalate(c: Ctx, user: string, source: Source): Promise<string> {
  const steps = c.items<Escalation>('escalation').map((x) => x.data).sort((a, b) => b.warns - a.warns);
  for (const [n, e] of steps.entries()) {
    const warns = Number(c.db.get(
      "SELECT count(*) AS n FROM cases WHERE guild=? AND user=? AND action='warn' AND state='active' AND created>?",
      c.g.id, user, Date.now() - e.within,
    )!.n);
    if (warns < e.warns) continue;
    if (warns > e.warns && n > 0) return ''; // this step already happened at an earlier warning
    const reason = `${count(warns, 'warning')} within ${fmtTime(e.within)}`;
    if (source === 'ai' && e.action !== 'timeout') {
      await c.app.alert(c.g, card(
        `<@${user}> now has ${reason}. Your escalation step is to ${e.action} them, but AI helped decide this warning, so a person has to confirm.`,
        'warn', [offer(c.app, c.g, [{ name: e.action, args: { who: user, why: reason } }], `${e.action === 'ban' ? 'Ban' : 'Kick'} them`, 'bad'), offer(c.app, c.g, [], 'Dismiss')],
      ));
      return `\nThey now have ${reason}. I asked staff to confirm the next step.`;
    }
    const next = await punish(c, { user, action: e.action, ms: e.ms, reason, source: 'escalation', quiet: false });
    return `\n${next.text}`;
  }
  return '';
}

onJob('unban', async (app, g, user, data) => {
  try {
    await app.rest.call('DELETE', `/guilds/${g.id}/bans/${user}`, undefined, 'Temporary ban ended');
  } catch (error) {
    if (!(error instanceof DiscordError) || error.status !== 404) throw error;
  }
  app.note(g, 'mod', `Temporary ban of <@${user}> ended · case ${data.id}`);
});

onCaseUndone.push((app, g, id) => {
  const row = app.db.get('SELECT user, action FROM cases WHERE guild=? AND id=?', g.id, id);
  if (row && app.get(g.id, 'cases.dm')) void app.dm(row.user, card(`Your ${row.action} in **${plain(g.name)}** was withdrawn (case ${id}). It no longer counts against you.`, 'ok'));
});

const WHY = 'text:500 Reason, shown to the member';

action('warn', 'moderator', 'Warn a member', { who: 'user! Member to warn', why: WHY },
  async (c, a) => (await punish(c, { user: a.who, action: 'warn', reason: a.why ?? '' })).text, { needs: P.Moderate });
action('timeout', 'moderator', 'Stop a member from talking for a while', { who: 'user! Member', for: 'time! How long, like 10m, 2h or 7d', why: WHY },
  async (c, a) => (await punish(c, { user: a.who, action: 'timeout', ms: a.for, reason: a.why ?? '' })).text, { needs: P.Moderate });
action('untimeout', 'moderator', 'End a timeout early', { who: 'user! Member', why: WHY }, async (c, a) => {
  const member = await c.target_(a.who, 'change');
  if (!member || member.until < Date.now()) throw new Fail(`<@${a.who}> is not timed out.`);
  const path = `/guilds/${c.g.id}/members/${a.who}`;
  await c.call('PATCH', path, { communication_disabled_until: null }, ['PATCH', path, { communication_disabled_until: new Date(member.until).toISOString() }]);
  return `Ended the timeout of <@${a.who}>`;
}, { needs: P.Moderate });
action('kick', 'moderator', 'Remove a member; they can join again', { who: 'user! Member', why: WHY },
  async (c, a) => (await punish(c, { user: a.who, action: 'kick', reason: a.why ?? '' })).text, { needs: P.Kick });
action('ban', 'moderator', 'Ban someone, for good or for a while',
  { who: 'user! Member, or the ID of someone who left', why: WHY, for: 'time Leave empty for a permanent ban', delete_days: 'int:0-7 Days of their messages to delete' },
  async (c, a) => (await punish(c, { user: a.who, action: 'ban', reason: a.why ?? '', ms: a.for, days: a.delete_days })).text, { needs: P.Ban });
action('softban', 'moderator', 'Kick a member and delete their last day of messages', { who: 'user! Member', why: WHY },
  async (c, a) => (await punish(c, { user: a.who, action: 'softban', reason: a.why ?? '' })).text, { needs: P.Ban });
action('unban', 'moderator', 'Lift a ban', { who: 'user! ID of the banned person', why: WHY }, async (c, a) => {
  c.why = a.why ?? '';
  c.target = a.who;
  const path = `/guilds/${c.g.id}/bans/${a.who}`;
  await c.call('DELETE', path, undefined, ['PUT', path, {}]);
  c.db.unjob(c.g.id, 'unban', a.who);
  return `Unbanned <@${a.who}>${a.why ? `\nReason: ${plain(a.why)}` : ''}`;
}, { needs: P.Ban });
action('massban', 'admin', 'Ban many accounts at once', { who: 'users! Members or IDs, separated by spaces', why: WHY, delete_days: 'int:0-7 Days of their messages to delete' }, async (c, a) => {
  if (a.who.length > 200) throw new Fail('You can ban up to 200 accounts at once.');
  for (const id of a.who) await c.target_(id, 'ban');
  c.target = undefined;
  c.why = a.why ?? '';
  const { banned_users: done = [] } = await c.call('POST', `/guilds/${c.g.id}/bulk-ban`, { user_ids: a.who, delete_message_seconds: (a.delete_days ?? 0) * 86400 });
  for (const id of done) c.undo.push({ t: 'rest', m: 'DELETE', p: `/guilds/${c.g.id}/bans/${id}` });
  return `Banned ${count(done.length, 'account')} of ${a.who.length}${a.why ? `\nReason: ${plain(a.why)}` : ''}`;
}, { needs: P.Ban | P.ManageGuild, confirm: true, preview: (_, a) => `**Ban ${count(a.who.length, 'account')}**\n${a.who.map((id) => `<@${id}>`).join(' ')}` });
action('nick', 'moderator', 'Change or clear a nickname', { who: 'user! Member', name: 'text:32 New nickname; leave empty to clear it' }, async (c, a) => {
  const member = await c.target_(a.who, 'rename');
  if (!member) throw new Fail(`<@${a.who}> is not in this server.`);
  const path = `/guilds/${c.g.id}/members/${a.who}`;
  await c.call('PATCH', path, { nick: a.name ?? null }, ['PATCH', path, { nick: member.nick }]);
  return a.name ? `Renamed <@${a.who}> to ${plain(a.name)}` : `Cleared the nickname of <@${a.who}>`;
}, { needs: P.ManageNicknames });

action('note add', 'moderator', 'Keep a private note about a member', { who: 'user! Member', text: 'text!:500 What to remember' }, (c, a) => {
  c.target = a.who;
  const id = String(c.db.next(c.g.id, 'note'));
  c.put('note', id, { user: a.who, by: c.me.id, text: a.text });
  return `Saved note ${id} about <@${a.who}>`;
});
action('note remove', 'moderator', 'Delete a note', { id: 'text! Note number' }, (c, a) => {
  c.need('note', a.id);
  c.drop('note', a.id);
  return `Deleted note ${a.id}`;
});

const CASE_LINE = (r: any) => `**${r.id}** ${label(r)} <@${r.user}> ${when(r.created)}${r.state === 'undone' ? ' (withdrawn)' : ''} — ${plain(clip(r.reason, 90))}`;

export function history(c: Ctx, user: string): string {
  const cases = c.db.all('SELECT * FROM cases WHERE guild=? AND user=? ORDER BY id DESC LIMIT 15', c.g.id, user);
  const notes = c.items<{ user: string; by: string; text: string }>('note').filter((n) => n.data.user === user);
  return [
    `**History of <@${user}>**`,
    cases.length ? cases.map(CASE_LINE).join('\n') : 'No cases.',
    ...(notes.length ? ['**Notes**', ...notes.slice(-10).map((n) => `${n.key}. ${plain(n.data.text)} (<@${n.data.by}>)`)] : []),
  ].join('\n');
}
action('history', 'moderator', 'Show a member’s cases and notes', { who: 'user! Member' }, (c, a) => history(c, a.who), { read: true });
onMenu('Case history', 'user', 1, (i, id) => i.say(card(history(i.ctx(), id))));

const caseOf = (c: Ctx, id: number) => {
  const row = c.db.get('SELECT * FROM cases WHERE guild=? AND id=?', c.g.id, id);
  if (!row) throw new Fail(`There is no case ${id}.`);
  return row;
};
action('case show', 'moderator', 'Show one case', { id: 'int! Case number' }, (c, a) => {
  const r = caseOf(c, a.id);
  const like = similar(c, `${r.reason} ${r.evidence ?? ''}`, r.rule ?? undefined, r.id);
  return {
    text: `**Case ${r.id}** · ${label(r)}${r.state === 'undone' ? ' · withdrawn' : ''}\nMember: <@${r.user}>\nBy: ${r.staff === c.app.cache.me ? `Sage (${r.source})` : `<@${r.staff}>`} ${when(r.created, 'f')}\nReason: ${plain(r.reason)}` +
      `${r.rule ? `\nRule: ${plain(clip(r.rule, 300))}` : ''}${r.channel ? `\nWhere: <#${r.channel}>` : ''}${r.evidence ? `\nMessage: ${hidden(r.evidence)}` : ''}` +
      `${r.appeal ? `\nAppeal: ${hidden(r.appeal)}` : ''}${like.length ? `\n\n**Similar cases**\n${like.map(CASE_LINE).join('\n')}` : ''}`,
    buttons: r.log && r.state === 'active' ? [{ id: `undo:${r.log}`, label: 'Undo' }] : [],
  };
}, { read: true });
action('case list', 'moderator', 'Show recent cases', { who: 'user Only this member', by: 'user Only cases by this staff member' }, (c, a) => {
  const found = c.db.all('SELECT * FROM cases WHERE guild=?1 AND (?2 IS NULL OR user=?2) AND (?3 IS NULL OR staff=?3) ORDER BY id DESC LIMIT 20', c.g.id, a.who ?? null, a.by ?? null);
  return found.map(CASE_LINE).join('\n') || 'No cases yet.';
}, { read: true });
action('case search', 'moderator', 'Find past cases about something', { text: 'text! What happened, in a few words' },
  (c, a) => similar(c, a.text, undefined).map(CASE_LINE).join('\n') || 'Nothing similar was found.', { read: true });
action('case reason', 'moderator', 'Correct the reason of a case', { id: 'int! Case number', why: 'text!:500 New reason' }, (c, a) => {
  const row = caseOf(c, a.id);
  if (row.staff !== c.me.id && c.me.level < 2) throw new Fail('Only admins can change someone else’s case.');
  c.db.run('UPDATE cases SET reason=? WHERE guild=? AND id=?', a.why, c.g.id, a.id);
  c.db.run('UPDATE cases_text SET text=? WHERE guild=? AND id=?', `${row.rule ?? ''} ${a.why} ${row.evidence ?? ''}`, c.g.id, a.id);
  return `Changed the reason of case ${a.id} from "${plain(row.reason)}" to "${plain(a.why)}"`;
});

action('undo', 'moderator', 'Undo a change that Sage made', { id: 'int Change number; leave empty for your latest' }, async (c, a) => undo(c, a.id ?? lastOwn(c)), {
  preview: (c, a) => {
    const row = c.db.get('SELECT id, summary FROM log WHERE guild=? AND id=?', c.g.id, a.id ?? lastOwn(c));
    if (!row) throw new Fail(`There is no change #${a.id}.`);
    return `**Undo #${row.id}**\n${row.summary}`;
  },
});
function lastOwn(c: Ctx): number {
  const row = c.db.get('SELECT id FROM log WHERE guild=? AND staff=? AND undo IS NOT NULL AND undone IS NULL ORDER BY id DESC LIMIT 1', c.g.id, c.me.id);
  if (!row) throw new Fail('You have no change to undo.');
  return row.id;
}
action('changes', 'moderator', 'Show what was changed lately, and by whom', { by: 'user Only changes by this person' }, (c, a) =>
  c.db.all('SELECT * FROM log WHERE guild=?1 AND (?2 IS NULL OR staff=?2) ORDER BY id DESC LIMIT 15', c.g.id, a.by ?? null)
    .map((r) => `**#${r.id}** ${when(r.created)} <@${r.staff}>: ${clip(r.summary.split('\n')[0], 140)}${r.undone ? ' (undone)' : ''}`).join('\n') || 'Nothing has been changed yet.', { read: true });

action('purge', 'moderator', 'Delete recent messages in a channel', {
  count: 'int!:1-500 How many recent messages to look at', who: 'user Only from this member', contains: 'text:100 Only messages with this text',
  only: 'pick:bots|links|files|embeds Only this kind of message', channel: 'channel Where; default is here',
}, async (c, a) => {
  const channel = c.g.channels.get(a.channel ?? c.channel);
  if (!channel) throw new Fail('I can’t see that channel.');
  if (!(permsIn(c.g, channel, c.me.id, c.me.roles) & P.ManageMessages)) throw new Fail(`You need Manage Messages in <#${channel.id}>.`);
  const wanted = a.contains?.toLowerCase();
  const recent = Date.now() - 14 * DAY + HOUR;
  const ids: string[] = [];
  let before = '';
  for (let left = a.count; left > 0; left -= 100) {
    const page: any[] = await c.app.rest.get(`/channels/${channel.id}/messages?limit=${Math.min(100, left)}${before}`);
    for (const m of page) {
      if (Date.parse(m.timestamp) < recent || m.pinned) continue;
      if (a.who && m.author.id !== a.who) continue;
      if (wanted && !m.content.toLowerCase().includes(wanted)) continue;
      if (a.only === 'bots' && !m.author.bot) continue;
      if (a.only === 'links' && !/https?:\/\//i.test(m.content)) continue;
      if (a.only === 'files' && !m.attachments.length) continue;
      if (a.only === 'embeds' && !m.embeds.length) continue;
      ids.push(m.id);
    }
    if (page.length < 100) break;
    before = `&before=${page.at(-1).id}`;
  }
  await removeMessages(c, channel.id, ids);
  return `Deleted ${count(ids.length, 'message')} in <#${channel.id}>${a.who ? ` from <@${a.who}>` : ''}`;
}, { needs: P.ManageMessages });

export async function removeMessages(c: Ctx, channel: string, ids: string[]) {
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    if (part.length === 1) await c.call('DELETE', `/channels/${channel}/messages/${part[0]}`);
    else await c.call('POST', `/channels/${channel}/messages/bulk-delete`, { messages: part });
  }
}

action('slowmode', 'moderator', 'Limit how often members can post', { for: 'text! Time between messages, like 10s or 5m, or "off"', channel: 'channel Where; default is here' }, async (c, a) => {
  const id = a.channel ?? c.channel;
  const ms = /^(off|0|none)$/i.test(a.for) ? 0 : parseTime(a.for);
  if (ms === undefined || ms > 6 * HOUR) throw new Fail('Slowmode can be "off" or up to 6 hours.');
  const now = await c.app.rest.get(`/channels/${id}`);
  await c.call('PATCH', `/channels/${id}`, { rate_limit_per_user: ms / 1000 }, ['PATCH', `/channels/${id}`, { rate_limit_per_user: now.rate_limit_per_user ?? 0 }]);
  return ms ? `Members can post in <#${id}> once every ${fmtTime(ms)}` : `Turned off slowmode in <#${id}>`;
}, { needs: P.ManageChannels });

const TALK = P.SendMessages | P.SendInThreads | P.PublicThreads | P.PrivateThreads | P.AddReactions;
const LOCKABLE = [0, 5, 15, 16];

/** Channel overrides that keep everyone but staff from posting. */
export function lockedOverrides(c: Ctx, channel: Channel): Overwrite[] {
  const staff = new Set([...c.g.roles.values()].filter((r) => r.id !== c.g.id && r.perms & (P.Moderate | P.ManageGuild | P.Administrator)).map((r) => r.id));
  const over = channel.over.map((o) => {
    if (o.id === c.g.id) return { ...o, allow: String(BigInt(o.allow) & ~TALK), deny: String(BigInt(o.deny) | TALK) };
    if (o.type === 1 || staff.has(o.id)) return o;
    return { ...o, allow: String(BigInt(o.allow) & ~TALK) };
  });
  if (!over.some((o) => o.id === c.g.id)) over.push({ id: c.g.id, type: 0, allow: '0', deny: String(TALK) });
  for (const id of staff) if (!over.some((o) => o.id === id)) over.push({ id, type: 0, allow: String(P.SendMessages | P.SendInThreads), deny: '0' });
  return over;
}
export async function lock(c: Ctx, channel: Channel) {
  if (c.item('lock', channel.id)) return false;
  const path = `/channels/${channel.id}`;
  const before = channel.over;
  await c.call('PATCH', path, { permission_overwrites: lockedOverrides(c, channel) }, ['PATCH', path, { permission_overwrites: before }]);
  c.put('lock', channel.id, before);
  return true;
}
async function unlock(c: Ctx, id: string) {
  const before = c.item<Overwrite[]>('lock', id);
  if (!before) return false;
  const now = c.g.channels.get(id)?.over ?? before;
  if (c.g.channels.has(id)) await c.call('PATCH', `/channels/${id}`, { permission_overwrites: before }, ['PATCH', `/channels/${id}`, { permission_overwrites: now }]);
  c.drop('lock', id);
  return true;
}
const openChannels = (c: Ctx) => [...c.g.channels.values()].filter((ch) => LOCKABLE.includes(ch.type) && permsIn(c.g, ch, '', []) & P.SendMessages);

/** Locks every channel that members can post in. */
export async function lockAll(c: Ctx): Promise<number> {
  const open = openChannels(c);
  let done = 0;
  for (let i = 0; i < open.length; i += 5) done += (await Promise.all(open.slice(i, i + 5).map((ch) => lock(c, ch)))).filter(Boolean).length;
  return done;
}
action('lock', 'moderator', 'Stop members from posting in a channel', { channel: 'channel Where; default is here', why: 'text:300 Shown in the channel' }, async (c, a) => {
  const channel = c.g.channels.get(a.channel ?? c.channel);
  if (!channel || !LOCKABLE.includes(channel.type)) throw new Fail('That kind of channel can’t be locked.');
  if (!(await lock(c, channel))) throw new Fail(`<#${channel.id}> is already locked.`);
  if (a.why) await c.app.send(channel.id, card(plain(a.why), 'warn', [], 'This channel is locked')).catch(() => {});
  return `Locked <#${channel.id}>`;
}, { needs: P.ManageChannels | P.ManageRoles });
action('unlock', 'moderator', 'Open a locked channel again', { channel: 'channel Where; default is here' }, async (c, a) => {
  const id = a.channel ?? c.channel;
  if (!(await unlock(c, id))) throw new Fail(`<#${id}> was not locked by me.`);
  return `Unlocked <#${id}>`;
}, { needs: P.ManageChannels | P.ManageRoles });
action('lockdown', 'admin', 'Lock every open channel, or open them again', { state: 'pick!:on|off Lock or unlock' }, async (c, a) => {
  if (a.state === 'on') return `Locked ${count(await lockAll(c), 'channel')}`;
  let done = 0;
  for (const { key } of c.items('lock')) if (await unlock(c, key)) done++;
  return `Unlocked ${count(done, 'channel')}`;
}, { needs: P.ManageChannels | P.ManageRoles, confirm: true, preview: (c, a) => (a.state === 'on' ? `**Lock ${count(openChannels(c).length, 'channel')}** so only staff can post` : `**Unlock ${count(c.items('lock').length, 'channel')}**`) });

action('escalate add', 'admin', 'Act automatically after a number of warnings', {
  warnings: 'int!:2-20 Number of warnings', then: 'pick!:timeout|kick|ban What happens', for: 'time Length of the timeout or ban', within: 'time Only count warnings this recent; default 30d',
}, (c, a) => {
  if (a.then === 'timeout' && (!a.for || a.for > MAX_TIMEOUT)) throw new Fail('Say how long the timeout lasts, up to 28 days.');
  c.put('escalation', String(a.warnings), { warns: a.warnings, within: a.within ?? 30 * DAY, action: a.then, ms: a.for } satisfies Escalation);
  return `After ${a.warnings} warnings within ${fmtTime(a.within ?? 30 * DAY)}: ${a.then}${a.for ? ` for ${fmtTime(a.for)}` : ''}`;
}, { needs: P.Ban | P.Kick });
action('escalate remove', 'admin', 'Remove an escalation step', { warnings: 'int! Number of warnings' }, (c, a) => {
  if (!c.drop('escalation', String(a.warnings))) throw new Fail(`There is no step at ${a.warnings} warnings.`);
  return `Removed the step at ${a.warnings} warnings`;
});
action('escalate list', 'moderator', 'Show the escalation steps', {}, (c) =>
  c.items<Escalation>('escalation').map((x) => x.data).sort((x, y) => x.warns - y.warns)
    .map((e) => `${e.warns} warnings within ${fmtTime(e.within)} → ${e.action}${e.ms ? ` ${fmtTime(e.ms)}` : ''}`).join('\n') || 'There are no escalation steps.', { read: true });

// Discord's own AutoMod stops messages before anyone sees them, so it is worth managing from here.
const AUTOMOD = { words: 1, spam: 3, presets: 4, mentions: 5 } as const;
const automodRules = (c: Ctx) => c.app.rest.get<any[]>(`/guilds/${c.g.id}/auto-moderation/rules`);
const automodRule = async (c: Ctx, name: string) => {
  const found = (await automodRules(c)).find((r) => r.name.toLowerCase() === name.toLowerCase() || r.id === name);
  if (!found) throw new Fail(`Discord AutoMod has no rule called "${plain(clip(name, 60))}".`);
  return found;
};
action('automod list', 'moderator', 'Show Discord’s own AutoMod rules', {}, async (c) =>
  (await automodRules(c)).map((r) => {
    const kind = Object.entries(AUTOMOD).find(([, n]) => n === r.trigger_type)?.[0] ?? 'other';
    return `${r.enabled ? '🟢' : '⚪'} **${plain(r.name)}** · ${kind}${r.trigger_metadata?.keyword_filter?.length ? ` · ${count(r.trigger_metadata.keyword_filter.length, 'word')}` : ''}`;
  }).join('\n') || 'Discord AutoMod has no rules yet.', { read: true, needs: P.ManageGuild });
action('automod add', 'admin', 'Add a Discord AutoMod rule, which blocks messages before they appear', {
  name: 'text!:80 Name of the rule', type: 'pick!:words|spam|presets|mentions What to block', words: 'text:2000 Words separated by commas; * matches anything',
  mentions: 'int:1-50 Most mentions allowed in one message', timeout: 'time Also time the member out, up to 28d',
}, async (c, a) => {
  if (a.type === 'words' && !a.words) throw new Fail('List the words to block.');
  const metadata = a.type === 'words' ? { keyword_filter: a.words!.split(',').map((w) => w.trim()).filter(Boolean) }
    : a.type === 'presets' ? { presets: [1, 2, 3] } : a.type === 'mentions' ? { mention_total_limit: a.mentions ?? 6 } : undefined;
  const log = c.get<string | null>('log.mod');
  const { id } = await c.call('POST', `/guilds/${c.g.id}/auto-moderation/rules`, {
    name: a.name, event_type: 1, trigger_type: AUTOMOD[a.type], trigger_metadata: metadata, enabled: true,
    actions: [{ type: 1 }, ...(log ? [{ type: 2, metadata: { channel_id: log } }] : []), ...(a.timeout ? [{ type: 3, metadata: { duration_seconds: Math.min(a.timeout, MAX_TIMEOUT) / 1000 } }] : [])],
  });
  c.undo.push({ t: 'rest', m: 'DELETE', p: `/guilds/${c.g.id}/auto-moderation/rules/${id}` } satisfies Undo);
  return `Added the AutoMod rule **${plain(a.name)}**`;
}, { needs: P.ManageGuild });
action('automod switch', 'admin', 'Turn a Discord AutoMod rule on or off', { name: 'text! Name of the rule', on: 'bool! On or off' }, async (c, a) => {
  const rule = await automodRule(c, a.name);
  const path = `/guilds/${c.g.id}/auto-moderation/rules/${rule.id}`;
  await c.call('PATCH', path, { enabled: a.on }, ['PATCH', path, { enabled: rule.enabled }]);
  return `Turned ${a.on ? 'on' : 'off'} the AutoMod rule **${plain(rule.name)}**`;
}, { needs: P.ManageGuild });
action('automod remove', 'admin', 'Delete a Discord AutoMod rule', { name: 'text! Name of the rule' }, async (c, a) => {
  const { id, name, event_type, trigger_type, trigger_metadata, actions, enabled, exempt_roles, exempt_channels } = await automodRule(c, a.name);
  await c.call('DELETE', `/guilds/${c.g.id}/auto-moderation/rules/${id}`, undefined,
    ['POST', `/guilds/${c.g.id}/auto-moderation/rules`, { name, event_type, trigger_type, trigger_metadata, actions, enabled, exempt_roles, exempt_channels }]);
  return `Deleted the AutoMod rule **${plain(name)}**`;
}, { needs: P.ManageGuild });

action('help', 'member', 'Show what Sage can do for you', {}, (c) => {
  const mine = [...ACTIONS.values()].filter((a) => c.me.level >= a.level);
  const groups = new Map<string, string[]>();
  for (const a of mine) {
    const [top, sub] = a.name.split(' ');
    groups.set(top!, [...(groups.get(top!) ?? []), ...(sub ? [sub] : [])]);
  }
  const lines = [...groups].map(([top, subs]) => `\`/${top}\`${subs.length ? ` ${subs.join(', ')}` : ` ${ACTIONS.get(top)?.about ?? ''}`}`);
  return `${c.me.level > 0 ? `Tell me what you want in plain words, starting with <@${c.app.cache.me}>. I show you the change before anything happens.\n\n` : ''}${lines.join('\n')}`;
}, { read: true, noAi: true });
