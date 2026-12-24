// How members reach staff: reports, appeals, tickets, forms and suggestions.
import { action, Ctx, offer, record, undo } from './actions.ts';
import { P, type Guild } from './discord.ts';
import { onButton, onForm, onMenu, type Press } from './interact.ts';
import { similar } from './moderation.ts';
import { card, setting, type Button, type Msg } from './sage.ts';
import { born, clip, count, DAY, Fail, fmtTime, hidden, HOUR, plain, when } from './util.ts';

setting('tickets.role', 'role Role that is called into new tickets');
setting('tickets.log', 'channel Where closed tickets are saved');
setting('suggestions.channel', 'channel Where members’ suggestions are posted');

/** Stops one person from flooding staff. */
const used = new Map<string, number[]>();
function limit(i: { user: string }, what: string, max: number, ms: number) {
  const key = `${what} ${i.user}`;
  const past = (used.get(key) ?? []).filter((t) => t > Date.now() - ms);
  if (past.length >= max) throw new Fail(`You can do this ${count(max, 'time')} per ${fmtTime(ms)}. Try again later.`);
  used.set(key, [...past, Date.now()]);
  if (used.size > 2000) used.clear();
}

// --- Reports ---

async function report(i: Press, user: string, why: string, message?: { id: string; channel: string; text: string }) {
  const c = i.ctx();
  if (user === c.me.id) throw new Fail('You can’t report yourself.');
  if (user === c.app.cache.me) throw new Fail('You can’t report me. Tell a moderator if I made a mistake.');
  limit(i, 'report', 5, HOUR);
  const who = { who: user, why: why || 'Reported by a member' };
  const buttons: Button[] = [
    ...(message ? [offer(c.app, c.g, [{ name: 'delete', args: { message: `${message.channel}/${message.id}` } }], 'Delete message', 'bad')] : []),
    offer(c.app, c.g, [{ name: 'warn', args: who }], 'Warn'),
    offer(c.app, c.g, [{ name: 'timeout', args: { ...who, for: HOUR } }], 'Time out 1h'),
    offer(c.app, c.g, [], 'Dismiss'),
  ];
  const past = c.db.get("SELECT count(*) AS n FROM cases WHERE guild=? AND user=? AND state='active'", c.g.id, user)!.n;
  const sent = await c.app.alert(c.g, card(
    `<@${c.me.id}> reported <@${user}>${message ? ` for a [message](https://discord.com/channels/${c.g.id}/${message.channel}/${message.id}) in <#${message.channel}>` : ''}\n${why ? `They say: ${plain(clip(why, 500))}\n` : ''}${message ? `${hidden(message.text)}\n` : ''}-# ${past ? `${count(past, 'earlier case')}` : 'No earlier cases'}`,
    'warn', buttons, 'New report',
  ));
  if (!sent) throw new Fail('This server has not set up reports yet. Please message a moderator.');
  await i.say(card('Thank you. Staff will look at it. The person you reported is not told who reported them.', 'ok'));
}
onMenu('Report to staff', 'message', 0, async (i, id) => {
  const m = i.raw.data.resolved?.messages?.[id];
  i.app.db.put(i.ctx().g.id, 'pending', `report ${i.user}`, { user: m.author.id, id, channel: m.channel_id, text: clip(m.content || (m.attachments?.length ? '(files)' : ''), 1000) });
  await i.form('report', 'Report this message', [{ id: 'why', label: 'What is wrong with it?', long: true, optional: true, max: 500 }]);
});
onForm('report', async (i) => {
  const m = i.ctx().item('pending', `report ${i.user}`);
  if (!m) throw new Fail('That took too long. Report it again.');
  await report(i, m.user, i.field('why'), m);
});
onButton('reportuser', (i, user) => i.form(`reportuser:${user}`, 'Report this member', [{ id: 'why', label: 'What happened?', long: true, max: 500 }]));
onForm('reportuser', (i, user) => report(i, user!, i.field('why')));
action('report', 'member', 'Tell staff about a member', { who: 'user! Member' }, (_, a) => ({
  text: `Report <@${a.who}> to staff? They won’t be told who reported them.`, buttons: [{ id: `reportuser:${a.who}`, label: 'Write report' }],
}), { read: true, noAi: true });
action('delete', 'moderator', 'Delete one message', { message: 'message! Link to the message' }, async (c, a) => {
  const [channel, id] = a.message.split('/');
  const text = c.db.get('SELECT text, user FROM messages WHERE id=?', id!);
  await c.call('DELETE', `/channels/${channel}/messages/${id}`);
  return `Deleted a message${text ? ` from <@${text.user}>` : ''} in <#${channel}>${text ? `\n${hidden(text.text, 300)}` : ''}`;
}, { needs: P.ManageMessages });

// --- Appeals ---

/** Works in direct messages too, because banned members have no other way to reach staff. */
const caseFor = (i: Press, guild: string, id: string): { g: Guild; row: any } => {
  const g = i.app.cache.guilds.get(guild);
  const row = g && i.app.db.get('SELECT * FROM cases WHERE guild=? AND id=? AND user=?', guild, Number(id), i.user);
  if (!g || !row) throw new Fail('I can’t find that case.');
  if (row.state !== 'active') throw new Fail('That case is already closed.');
  if (row.appeal) throw new Fail('You have already appealed this. Staff will answer here.');
  if (row.created < Date.now() - 180 * DAY) throw new Fail('That case is too old to appeal.');
  return { g, row };
};
onButton('appeal', async (i, guild, id) => {
  caseFor(i, guild!, id!);
  await i.form(`appeal:${guild}:${id}`, 'Appeal this decision', [
    { id: 'what', label: 'What happened, from your side?', long: true, max: 800 },
    { id: 'rule', label: 'What did the rule mean to you?', long: true, max: 400, optional: true },
    { id: 'next', label: 'What would you do differently?', long: true, max: 400, optional: true },
  ]);
});
onForm('appeal', async (i, guild, id) => {
  const { g, row } = caseFor(i, guild!, id!);
  const answers = [['What happened', 'what'], ['The rule', 'rule'], ['Next time', 'next']].map(([label, key]) => [label, i.field(key!)]).filter(([, v]) => v);
  if ((answers[0]?.[1]?.length ?? 0) < 15) throw new Fail('Please describe what happened in a full sentence, so staff can understand your side.');
  const text = answers.map(([label, v]) => `${label}: ${v}`).join('\n');
  const c = Ctx.auto(i.app, g);
  const like = similar(c, `${row.reason} ${row.evidence ?? ''}`, row.rule ?? undefined, row.id);
  const sent = await i.app.alert(g, card(
    `<@${i.user}> appeals **case ${row.id}** (${row.action}${row.ms ? ` ${fmtTime(row.ms)}` : ''}, ${when(row.created)}) by ${row.staff === i.app.cache.me ? 'Sage' : `<@${row.staff}>`}.\nReason given: ${plain(row.reason)}${row.evidence ? `\nMessage: ${hidden(row.evidence, 400)}` : ''}\n\n${plain(clip(text, 1500))}${like.length ? `\n\n-# Similar: ${like.map((x) => `case ${x.id} (${x.action}${x.ms ? ` ${fmtTime(x.ms)}` : ''})`).join(', ')}` : ''}${row.staff === i.app.cache.me ? '' : `\n-# Someone other than <@${row.staff}> should decide this.`}`,
    'info', [
      { id: `decide:${row.id}:yes`, label: 'Accept and undo', look: 'good' },
      { id: `decide:${row.id}:no`, label: 'Keep the decision' },
      { id: `decide:${row.id}:ask`, label: 'Ask a question' },
    ], 'Appeal',
  ));
  if (!sent) throw new Fail('This server has not set up appeals yet.');
  i.app.db.run('UPDATE cases SET appeal=? WHERE guild=? AND id=?', clip(text, 1500), g.id, row.id);
  await i.say(card('Your appeal was sent. You get the answer in this chat.', 'ok'));
});

const decider = (i: Press, id: string) => {
  const c = i.ctx();
  if (c.me.level < 1) throw new Fail('Only staff can answer this.');
  const row = c.db.get('SELECT * FROM cases WHERE guild=? AND id=?', c.g.id, Number(id));
  if (row?.state !== 'active') throw new Fail('This case is already closed.');
  if (row.user === c.me.id) throw new Fail('You can’t decide your own appeal.');
  // A fresh pair of eyes, unless nobody else has answered for a day.
  if (row.staff === c.me.id && c.me.level < 3 && Date.now() - born(i.raw.message.id) < DAY)
    throw new Fail('You made this decision, so someone else should answer the appeal. If nobody has within a day, you can.');
  return { c, row };
};
onButton('decide', async (i, id, choice) => {
  decider(i, id!);
  await i.form(`decide:${id}:${choice}`, choice === 'yes' ? 'Accept the appeal' : choice === 'no' ? 'Keep the decision' : 'Ask the member', [
    { id: 'text', label: choice === 'ask' ? 'Your question' : 'Message to the member', long: true, max: 800, optional: choice === 'yes' },
  ]);
});
onForm('decide', async (i, id, choice) => {
  const { c, row } = decider(i, id!);
  await i.wait(false, true);
  const text = i.field('text');
  if (choice === 'ask') {
    const sent = await c.app.dm(row.user, card(`Staff of **${plain(c.g.name)}** ask about your appeal of case ${id}:\n${plain(text)}`, 'info', [{ id: `answer:${c.g.id}:${id}`, label: 'Answer' }]));
    return i.update(withNote(i, sent ? `<@${c.me.id}> asked: ${plain(text)}` : 'I could not message them. Their direct messages are closed.', true));
  }
  if (choice === 'yes') {
    if (!row.log) throw new Fail('I can no longer undo this case by myself. Undo it by hand.');
    await undo(c, row.log); // checks permissions, reverses it and tells the member
  } else c.db.run("UPDATE cases SET state='upheld' WHERE guild=? AND id=?", c.g.id, row.id);
  if (choice === 'no' || text) await c.app.dm(row.user, card(`${choice === 'yes' ? 'Your appeal was accepted' : 'Your appeal was read, and the decision stays'} (case ${id}, **${plain(c.g.name)}**).${text ? `\n${plain(text)}` : ''}`, choice === 'yes' ? 'ok' : 'info'));
  record(c, 'appeal', `${choice === 'yes' ? 'Accepted' : 'Declined'} the appeal of case ${id}${text ? `: ${plain(clip(text, 300))}` : ''}`);
  await i.update(withNote(i, `${choice === 'yes' ? 'Accepted' : 'Decision kept'} by <@${c.me.id}>${text ? `: ${plain(text)}` : ''}`));
});
onButton('answer', (i, guild, id) => i.form(`answer:${guild}:${id}`, 'Answer staff', [{ id: 'text', label: 'Your answer', long: true, max: 800 }]));
onForm('answer', async (i, guild, id) => {
  const g = i.app.cache.guilds.get(guild!);
  const row = g && i.app.db.get("SELECT id FROM cases WHERE guild=? AND id=? AND user=? AND state='active'", guild!, Number(id), i.user);
  if (!g || !row) throw new Fail('That case is already closed.');
  limit(i, 'answer', 5, HOUR);
  await i.app.alert(g, card(`<@${i.user}> answered about their appeal of case ${id}:\n${plain(i.field('text'))}`));
  await i.say(card('Sent to staff.', 'ok'));
});

/** Keeps a card's text and adds a line below it. */
const withNote = (i: Press, text: string, buttons = false): Msg => ({
  embeds: [...i.raw.message.embeds, { description: text }].slice(-10), components: buttons ? i.raw.message.components : [],
});

// --- Tickets ---

action('ticket panel', 'admin', 'Post a button that opens private tickets', { channel: 'channel Where; default is here', text: 'text:1000 Text above the button', label: 'text:40 Text on the button' }, async (c, a) => {
  const channel = a.channel ?? c.channel;
  const { id } = await c.app.send(channel, card(a.text ?? 'Need help from staff? Open a private ticket.', 'info', [{ id: 'ticket', label: a.label ?? 'Open a ticket', look: 'main' }]));
  c.undo.push({ t: 'rest', m: 'DELETE', p: `/channels/${channel}/messages/${id}` });
  return `Posted a ticket button in <#${channel}>`;
}, { needs: P.ManageChannels });
onButton('ticket', (i) => i.form('ticket', 'Open a ticket', [{ id: 'about', label: 'What do you need help with?', long: true, max: 800 }]));
onForm('ticket', async (i) => {
  const c = i.ctx();
  if (c.items('ticket').filter((t) => t.data.user === i.user).length >= 2) throw new Fail('You already have two open tickets.');
  limit(i, 'ticket', 4, HOUR);
  await i.wait();
  const n = c.db.next(c.g.id, 'ticket');
  // A private thread needs no extra channel, and only staff and the member can see it.
  const thread = await c.app.rest.call('POST', `/channels/${c.channel}/threads`, { name: `ticket-${n}`, type: 12, invitable: false, auto_archive_duration: 10080 });
  c.db.put(c.g.id, 'ticket', thread.id, { user: i.user, n, about: i.field('about') });
  const role = c.get<string | null>('tickets.role');
  await c.app.send(thread.id, {
    ...card(plain(i.field('about')), 'info', [{ id: 'close', label: 'Close ticket' }], `Ticket ${n}`),
    content: `<@${i.user}>${role ? ` <@&${role}>` : ''}`, allowed_mentions: { users: [i.user], roles: role ? [role] : [] },
  });
  await i.say(card(`Your ticket is here: <#${thread.id}>`, 'ok'));
});
async function closeTicket(c: Ctx, id: string) {
  const t = c.item<{ user: string; n: number; about: string }>('ticket', id);
  if (!t) throw new Fail('This is not an open ticket.');
  if (t.user !== c.me.id && c.me.level < 1) throw new Fail('Only staff or the person who opened it can close this.');
  const keep = c.get<string | null>('tickets.log');
  if (keep) {
    const lines: string[] = [];
    let before = '';
    for (let page = 0; page < 10; page++) {
      const list: any[] = await c.app.rest.get(`/channels/${id}/messages?limit=100${before}`);
      for (const m of list) lines.push(`${m.timestamp.slice(0, 16)} ${m.author.username}: ${m.content || m.embeds?.[0]?.description || ''}${m.attachments?.length ? ` [${m.attachments.map((x: any) => x.filename).join(', ')}]` : ''}`);
      if (list.length < 100) break;
      before = `&before=${list.at(-1).id}`;
    }
    await c.app.send(keep, { ...card(`Ticket ${t.n} by <@${t.user}>, closed by <@${c.me.id}>`), files: [{ name: `ticket-${t.n}.txt`, data: lines.reverse().join('\n') }] });
  }
  c.db.drop(c.g.id, 'ticket', id);
  await c.app.send(id, card(`Closed by <@${c.me.id}>.`));
  await c.app.rest.call('PATCH', `/channels/${id}`, { archived: true, locked: true });
}
onButton('close', async (i) => {
  await i.wait();
  await closeTicket(i.ctx(), i.raw.channel_id);
  await i.say('Ticket closed.');
});
action('ticket close', 'moderator', 'Close this ticket', {}, async (c) => (await closeTicket(c, c.channel), 'Ticket closed'));

// --- Forms ---

interface Form {
  questions: string[];
  to: string;
  role?: string;
}
action('form create', 'admin', 'Make a form, for example for staff applications', {
  name: 'text!:40 Name of the form', questions: 'text!:300 Up to 5 questions, separated by |', to: 'channel! Private channel where answers arrive', role: 'role Role that people get when accepted', channel: 'channel Where to post the button; default is here',
}, async (c, a) => {
  const questions = a.questions.split('|').map((q) => q.trim()).filter(Boolean);
  if (!questions.length || questions.length > 5 || questions.some((q) => q.length > 45)) throw new Fail('Write 1 to 5 questions of at most 45 characters each, separated by |.');
  if (a.role) c.role(a.role);
  const id = String(c.db.next(c.g.id, 'form'));
  const channel = a.channel ?? c.channel;
  const { id: message } = await c.app.send(channel, card(plain(a.name), 'info', [{ id: `form:${id}`, label: 'Fill in', look: 'main' }]));
  c.undo.push({ t: 'rest', m: 'DELETE', p: `/channels/${channel}/messages/${message}` });
  c.put('form', id, { name: a.name, questions, to: a.to, role: a.role });
  return `Posted form ${id}, **${plain(a.name)}**, in <#${channel}>. Answers arrive in <#${a.to}>${a.role ? ` and accepted people get <@&${a.role}>` : ''}`;
}, { needs: P.ManageRoles });
action('form remove', 'admin', 'Stop accepting answers to a form', { id: 'text! Form number' }, (c, a) => {
  c.need('form', a.id);
  c.drop('form', a.id);
  return `Closed form ${a.id}`;
});
action('form list', 'moderator', 'Show the forms', {}, (c) => c.items<Form & { name: string }>('form').map((f) => `${f.key}. **${plain(f.data.name)}** → <#${f.data.to}>`).join('\n') || 'There are no forms.', { read: true });
const formOf = (i: Press, id: string) => i.ctx().need<Form & { name: string }>('form', id, 'open form');
onButton('form', (i, id) => {
  const f = formOf(i, id!);
  return i.form(`form:${id}`, f.name, f.questions.map((q, n) => ({ id: `q${n}`, label: q, long: true, max: 800 })));
});
onForm('form', async (i, id) => {
  const f = formOf(i, id!);
  limit(i, `form ${id}`, 2, DAY);
  await i.app.send(f.to, card(
    `From <@${i.user}>\n\n${f.questions.map((q, n) => `**${plain(q)}**\n${plain(i.field(`q${n}`))}`).join('\n\n')}`, 'info',
    [{ id: `formdone:${id}:${i.user}:yes`, label: 'Accept', look: 'good' }, { id: `formdone:${id}:${i.user}:no`, label: 'Decline' }], plain(f.name),
  ));
  await i.say(card('Sent. Thank you!', 'ok'));
});
onButton('formdone', async (i, id, user, choice) => {
  const c = i.ctx();
  if (c.me.level < 1) throw new Fail('Only staff can answer this.');
  const f = formOf(i, id!);
  if (choice === 'yes' && f.role) {
    c.role(f.role); // whoever accepts must be allowed to give this role themselves
    const path = `/guilds/${c.g.id}/members/${user}/roles/${f.role}`;
    await c.call('PUT', path, undefined, ['DELETE', path]);
  }
  c.target = user;
  record(c, 'form', `${choice === 'yes' ? 'Accepted' : 'Declined'} <@${user}> for **${plain(f.name)}**`);
  await c.app.dm(user!, card(`Your answer to **${plain(f.name)}** in **${plain(c.g.name)}** was ${choice === 'yes' ? 'accepted' : 'declined'}.`, choice === 'yes' ? 'ok' : 'info'));
  await i.update(withNote(i, `${choice === 'yes' ? 'Accepted' : 'Declined'} by <@${c.me.id}>`));
});

// --- Suggestions ---

interface Idea {
  user: string;
  text: string;
  channel: string;
  message: string;
  up: string[];
  down: string[];
  state?: string;
}
const ideaCard = (id: string, s: Idea): Msg => card(
  `${plain(s.text)}\n\n-# From <@${s.user}>${s.state ? `\n${s.state}` : ''}`, s.state ? (s.state.startsWith('✅') ? 'ok' : 'bad') : 'info',
  s.state ? [] : [{ id: `idea:${id}:up`, label: `👍 ${s.up.length}` }, { id: `idea:${id}:down`, label: `👎 ${s.down.length}` }], `Suggestion ${id}`,
);
action('suggest', 'member', 'Suggest something for the server', { idea: 'text!:1000 Your idea' }, async (c, a) => {
  const channel = c.get<string | null>('suggestions.channel');
  if (!channel) throw new Fail('This server does not collect suggestions.');
  limit({ user: c.me.id }, 'suggest', 3, HOUR);
  const id = String(c.db.next(c.g.id, 'idea'));
  const s: Idea = { user: c.me.id, text: a.idea, channel, message: '', up: [], down: [] };
  s.message = (await c.app.send(channel, ideaCard(id, s))).id;
  c.db.put(c.g.id, 'idea', id, s);
  return `Posted your suggestion in <#${channel}>.`;
}, { noAi: true });
onButton('idea', async (i, id, way) => {
  const c = i.ctx();
  const s = c.need<Idea>('idea', id!, 'suggestion');
  const mine = way === 'up' ? s.up : s.down;
  const had = mine.includes(i.user);
  s.up = s.up.filter((u) => u !== i.user);
  s.down = s.down.filter((u) => u !== i.user);
  if (!had) (way === 'up' ? s.up : s.down).push(i.user);
  c.db.put(c.g.id, 'idea', id!, s);
  await i.update(ideaCard(id!, s));
});
action('suggestion', 'moderator', 'Accept or decline a suggestion', { id: 'text! Suggestion number', answer: 'pick!:accept|decline Your decision', why: 'text:500 Shown with the suggestion' }, async (c, a) => {
  const s = c.need<Idea>('idea', a.id, 'suggestion');
  const next = { ...s, state: `${a.answer === 'accept' ? '✅ Accepted' : '❌ Declined'}${a.why ? `: ${plain(a.why)}` : ''}` };
  await c.app.edit(s.channel, s.message, ideaCard(a.id, next));
  c.put('idea', a.id, next);
  c.undo.push({ t: 'rest', m: 'PATCH', p: `/channels/${s.channel}/messages/${s.message}`, b: ideaCard(a.id, s) });
  return `${a.answer === 'accept' ? 'Accepted' : 'Declined'} suggestion ${a.id}`;
});
