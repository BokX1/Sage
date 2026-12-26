import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { sweep } from '../src/jobs.ts';
import { boot, GUILD, ID, textOf } from './fake.ts';

const { fake, app, stop } = await boot();
after(stop);
beforeEach(() => void (fake.calls = []));
const DAY = 86_400_000;
/** Every row in the database that still names this ID, whatever the table. */
const traces = (id: string) =>
  ['settings', 'items', 'cases', 'cases_text', 'log', 'messages', 'verdicts', 'jobs', 'xp', 'spend', 'counters']
    .flatMap((table) => app.db.all(`SELECT * FROM ${table}`).map((row) => `${table}: ${JSON.stringify(row)}`)).filter((row) => row.includes(id));
const buttonsOf = (msg: any) => (msg.components ?? []).flatMap((row: any) => row.components.map((b: any) => b.label));

test('members see what is kept and delete their own data, but not their cases', async () => {
  await fake.command(ID.ann, 'birthday set', { day: 4, month: 5 });
  await fake.command(ID.ann, 'highlight add', { word: 'lantern' });
  await fake.command(ID.ann, 'remind add', { in: '2h', text: 'tea' });
  await fake.command(ID.bob, 'birthday set', { day: 6, month: 7 });
  await fake.command(ID.mod, 'warn', { who: ID.ann, why: 'rude' });
  app.db.run('INSERT INTO xp VALUES(?,?,500,0)', GUILD, ID.ann);
  app.db.put(GUILD, 'roles', ID.ann, [ID.rTrusted]);

  const shown = await fake.command(ID.ann, 'privacy');
  assert.match(textOf(shown), /delete now:\*\* level points, birthday, followed words, reminders\n[\s\S]*1 moderation case[\s\S]*Privacy policy/);
  const ask = await fake.press(ID.ann, shown, 'Delete my data');
  assert.match(textOf(ask), /can’t be undone/);
  assert.ok(app.db.item(GUILD, 'birthday', ID.ann), 'nothing is deleted before the second press');
  assert.match(textOf(await fake.press(ID.ann, ask, 'Delete it')), /Done/);

  for (const kind of ['birthday', 'highlight']) assert.equal(app.db.item(GUILD, kind, ID.ann), undefined);
  assert.equal(app.db.get("SELECT 1 FROM jobs WHERE kind='remind'"), undefined);
  assert.equal(app.db.get('SELECT 1 FROM xp WHERE user=?', ID.ann), undefined);
  assert.ok(app.db.item(GUILD, 'birthday', ID.bob), 'other members keep theirs');
  assert.ok(app.db.get('SELECT 1 FROM cases WHERE user=?', ID.ann), 'cases are for staff to decide');
  assert.ok(app.db.item(GUILD, 'roles', ID.ann), 'saved roles stay, or leaving would shed a punishment role');
  assert.deepEqual(buttonsOf(await fake.command(ID.ann, 'privacy')), ['Ask staff to delete the rest']);
});

test('staff get the request, and only an admin can delete the whole record', async () => {
  await fake.command(ID.mod, 'note add', { who: ID.ann, text: 'watch her' });
  await fake.command(ID.mod, 'timeout', { who: ID.ann, for: '1h', why: 'spamming lanterns' });
  await fake.command(ID.mod, 'warn', { who: ID.bob, why: 'rude' });
  app.db.put(GUILD, 'idea', '7', { user: ID.bob, text: 'more tea', channel: ID.general, message: '1', up: [ID.ann, ID.cat], down: [] });
  app.db.put(GUILD, 'invited', ID.dan, ID.ann);
  app.db.run("INSERT INTO messages VALUES('1',?,?,?,'[]','hello','{}',?)", GUILD, ID.general, ID.ann, Date.now());

  const shown = await fake.command(ID.ann, 'privacy');
  assert.match(textOf(await fake.press(ID.ann, shown, 'Ask staff to delete the rest')), /have your request/);
  assert.match(textOf(await fake.press(ID.ann, shown, 'Ask staff to delete the rest')), /already know/);
  const card = fake.posts(ID.staff)[0];
  assert.match(textOf(card), /Privacy request/);
  assert.match(textOf(await fake.press(ID.mod, card, 'Delete everything')), /Only admins/);
  assert.ok(app.db.get('SELECT 1 FROM cases WHERE user=?', ID.ann));

  assert.match(textOf(await fake.press(ID.admin, card, 'Delete everything')), /Deleted everything I kept/);
  assert.deepEqual(traces(ID.ann).filter((row) => !row.includes('"action":"forget"')), [], 'only the line that says it was deleted is left');
  assert.deepEqual(app.db.item(GUILD, 'idea', '7').up, [ID.cat], 'other people’s votes stay');
  assert.ok(app.db.get('SELECT 1 FROM cases WHERE user=?', ID.bob));
  assert.ok(app.db.get("SELECT 1 FROM log WHERE action='timeout' AND staff=?", ID.mod), 'the log still says what staff did');
  assert.equal(app.db.get("SELECT 1 FROM cases_text WHERE cases_text MATCH 'lanterns'"), undefined);
});

test('nobody can wipe their own record or that of someone above them', async () => {
  for (const who of [ID.admin, ID.owner]) assert.ok(!/Deleted/.test(textOf(await fake.command(ID.admin, 'forget', { who }))));
  assert.match(textOf(await fake.command(ID.mod, 'forget', { who: ID.bob })), /Only admins/);
});

test('a server’s data is deleted 30 days after Sage was removed, and not before', async () => {
  const gone = '100000000000000077';
  const left = () => app.db.item<number>('', 'left', gone);
  app.set(gone, 'messages.days', 3);
  app.db.put(gone, 'note', '1', { user: ID.cat, by: ID.mod, text: 'x' });
  app.db.run("INSERT INTO cases(guild,id,user,staff,action,reason,source,created) VALUES(?,1,?,?,'warn','x','staff',?)", gone, ID.cat, ID.mod, Date.now());

  await sweep(app);
  assert.equal(left(), undefined, 'just after a start Sage waits for Discord to name its servers');
  (app as { started: number }).started = Date.now() - DAY;
  await sweep(app);
  assert.ok(left());
  await sweep(app);
  assert.equal(app.get(gone, 'messages.days'), 3, 'still there in case it was a mistake');

  // Added back in time: the clock starts again.
  app.cache.guilds.set(gone, { ...app.cache.guilds.get(GUILD)!, id: gone });
  await sweep(app);
  assert.equal(left(), undefined);
  app.cache.guilds.delete(gone);

  app.db.put('', 'left', gone, Date.now() - 31 * DAY);
  await sweep(app);
  assert.deepEqual(traces(gone), []);
  assert.equal(app.get(gone, 'messages.days'), 7, 'the remembered setting is gone too');
  assert.ok(app.db.get('SELECT 1 FROM cases WHERE guild=?', GUILD), 'servers Sage is in keep everything');
});
