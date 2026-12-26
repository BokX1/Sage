// Puts the pieces together and connects to Discord.
import { Gateway, INVITE } from './discord.ts';
import { handleInteraction, register } from './interact.ts';
import { startJobs } from './jobs.ts';
import { startMessages } from './messages.ts';
import { Sage, starters, type Env } from './sage.ts';
import { log } from './util.ts';
import './moderation.ts';
import './settings.ts';
import './talk.ts';
import './guard.ts';
import './rules.ts';
import './support.ts';
import './tools.ts';
import './community.ts';
import './feeds.ts';
import './privacy.ts';

// Servers, members, moderation, invites, voice, messages, reactions, message text.
const INTENTS = [0, 1, 2, 6, 7, 9, 10, 15].reduce((sum, bit) => sum | (1 << bit), 0);

let begun = false;

export async function start(env: Env, onFatal: (message: string) => void = () => {}) {
  if (begun) throw new Error('Only one Sage can run in a process');
  begun = true;
  const app = new Sage(env);
  startMessages(app);
  for (const work of starters) work(app);

  const { url } = await app.rest.get('/gateway/bot');
  const gateway = new Gateway(env.token, INTENTS, url, (type, data) => {
    if (type === 'VOICE_STATE_UPDATE') data.was = app.cache.guilds.get(data.guild_id)?.voice.get(data.user_id) ?? null;
    app.cache.apply(type, data);
    if (type === 'READY') {
      app.appId = data.application.id;
      if (!data.guilds.length) log('info', `Sage is not in a server yet. Invite it: https://discord.com/oauth2/authorize?client_id=${app.appId}&scope=bot+applications.commands&permissions=${INVITE}`);
      register(app).catch((error) => log('error', 'could not register commands', error));
    } else if (type === 'INTERACTION_CREATE') void handleInteraction(app, data);
    else {
      const g = app.cache.guilds.get(data?.guild_id ?? data?.id);
      if (g) void app.emit(type, g, data);
    }
  }, onFatal);
  gateway.connect();
  const stopJobs = startJobs(app);
  return {
    app, gateway,
    stop() {
      stopJobs();
      gateway.stop();
      app.db.close();
    },
  };
}
