// What Sage keeps about people, and how it gets deleted. Discord asks every bot for both.
import { action, offer } from './actions.ts';
import { onButton } from './interact.ts';
import { everyHour } from './jobs.ts';
import { card, type Sage } from './sage.ts';
import { count, DAY, Fail, MIN } from './util.ts';

export const POLICY = 'https://valkorym.com/sage/privacy/';

/** What members can delete themselves. Not saved roles or recent messages: that would be a way around moderation. */
const OWN: [label: string, table: string, where: string][] = [
  ['level points', 'xp', 'user=?'],
  ['birthday', 'items', "key=? AND kind='birthday'"],
  ['followed words', 'items', "key=? AND kind='highlight'"],
  ['away message', 'items', "key=? AND kind='afk'"],
  ['who invited you', 'items', "key=? AND kind='invited'"],
  ['giveaway entries', 'items', "key=? AND kind LIKE 'join %'"],
  ['reminders', 'jobs', "key LIKE ? || ' %' AND kind='remind'"],
];
const deleteOwn = (app: Sage, guild: string, user: string) => {
  for (const [, table, where] of OWN) app.db.run(`DELETE FROM ${table} WHERE guild=? AND ${where}`, guild, user);
};

action('privacy', 'member', 'See what I keep about you, and delete it', {}, (c) => {
  const n = (table: string, where: string) => Number(c.db.get(`SELECT count(*) AS n FROM ${table} WHERE guild=? AND ${where}`, c.g.id, c.me.id)!.n);
  const own = OWN.filter(([, table, where]) => n(table, where)).map(([label]) => label);
  const cases = n('cases', 'user=?');
  const days = c.get<number>('messages.days');
  return {
    text: [
      `**You can delete now:** ${own.join(', ') || 'nothing is saved'}`,
      `**Goes away by itself:** ${days ? `your recent messages, after ${count(days, 'day')} or when you delete them` : 'I don’t keep messages here'}`,
      `**Staff decide:** ${cases ? count(cases, 'moderation case') : 'no moderation cases'}, and any notes, tickets or suggestions`,
      `[Privacy policy](${POLICY})`,
    ].join('\n'),
    buttons: [
      ...(own.length ? [{ id: 'forgetme', label: 'Delete my data', look: 'bad' as const }] : []),
      { id: 'forgetask', label: 'Ask staff to delete the rest' },
    ],
  };
}, { read: true, noAi: true });

onButton('forgetme', async (i, sure) => {
  const c = i.ctx();
  if (!sure) return i.update(card('Delete your level, birthday, followed words, away message, giveaway entries, reminders and who invited you? This can’t be undone.', 'warn', [{ id: 'forgetme:yes', label: 'Delete it', look: 'bad' }]));
  c.db.tx(() => deleteOwn(c.app, c.g.id, c.me.id));
  await i.update(card('Done. That data is gone.', 'ok'));
});
onButton('forgetask', async (i) => {
  const c = i.ctx();
  if (c.item('pending', `forget ${c.me.id}`)) throw new Fail('Staff already know. They will get to it.');
  const sent = await c.app.alert(c.g, card(
    `<@${c.me.id}> asks you to delete everything I keep about them, including cases and notes.\n-# Privacy laws may give them this right. An admin has to decide.`, 'warn',
    [offer(c.app, c.g, [{ name: 'forget', args: { who: c.me.id } }], 'Delete everything', 'bad'), offer(c.app, c.g, [], 'Dismiss')], 'Privacy request',
  ));
  if (!sent) throw new Fail('This server has no staff channel yet. Please message an admin.');
  c.db.put(c.g.id, 'pending', `forget ${c.me.id}`, { user: c.me.id });
  await i.say(card('Staff have your request.', 'ok'));
});

action('forget', 'admin', 'Delete everything I keep about a member, for a privacy request', { who: 'user! Member' }, async (c, a) => {
  await c.target_(a.who, 'forget');
  const { db } = c;
  db.tx(() => {
    deleteOwn(c.app, c.g.id, a.who);
    db.run('DELETE FROM cases_text WHERE guild=? AND id IN (SELECT id FROM cases WHERE guild=? AND user=?)', c.g.id, c.g.id, a.who);
    for (const table of ['cases', 'verdicts', 'messages']) db.run(`DELETE FROM ${table} WHERE guild=? AND user=?`, c.g.id, a.who);
    db.run("DELETE FROM items WHERE guild=? AND key=? AND kind IN ('roles','secured')", c.g.id, a.who);
    for (const row of db.all('SELECT kind, key, data FROM items WHERE guild=? AND instr(data, ?)', c.g.id, a.who)) {
      const data = JSON.parse(row.data);
      if (data === a.who || data.user === a.who) db.drop(c.g.id, row.kind, row.key);
      // Votes and winner lists belong to others too, so only this person is taken out.
      else db.put(c.g.id, row.kind, row.key, JSON.parse(row.data, (_, v) => (Array.isArray(v) ? v.filter((x) => x !== a.who) : v)));
    }
    // The log still says who did what and when, but no longer about whom or why.
    db.run("UPDATE log SET undo=NULL, target=NULL, summary='Deleted for a privacy request' WHERE guild=? AND (target=? OR instr(summary, ?))", c.g.id, a.who, a.who);
  });
  return `Deleted everything I kept about <@${a.who}>. Bans and timeouts on Discord stay.`;
}, { confirm: true, noAi: true, preview: (_, a) => `**Delete everything I keep about <@${a.who}>**\nCases, notes, messages, level and the rest. Bans and timeouts on Discord stay.` });

// A server's data is deleted 30 days after Sage was removed from it, so an accidental kick loses nothing.
everyHour((app) => {
  // Right after a start, Discord may not have named every server yet.
  if (!app.appId || Date.now() - app.started < 10 * MIN) return;
  for (const { guild } of app.db.all('SELECT guild FROM settings UNION SELECT guild FROM items UNION SELECT guild FROM cases UNION SELECT guild FROM xp UNION SELECT guild FROM log')) {
    if (!guild) continue;
    const since = app.db.item<number>('', 'left', guild);
    if (app.cache.guilds.has(guild)) since && app.db.drop('', 'left', guild);
    else if (!since) app.db.put('', 'left', guild, Date.now());
    else if (since < Date.now() - 30 * DAY) {
      app.erase(guild);
      app.db.drop('', 'left', guild);
    }
  }
});
