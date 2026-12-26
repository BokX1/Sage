import { flushCompileCache } from 'node:module';
import type { Env } from './sage.ts';
import { log } from './util.ts';

// The installer runs this first, to see whether this version works here at all.
if (process.argv.includes('--check')) {
  await import('./start.ts');
  const { Db, VERSION } = await import('./db.ts');
  new Db(':memory:').close();
  flushCompileCache();
  console.log(`ok ${VERSION}`);
  process.exit(0);
}

const read = (name: string) => process.env[name]?.trim() || undefined;
const yes = (name: string) => /^(1|true|yes)$/i.test(read(name) ?? '');
const token = read('DISCORD_TOKEN');
if (!token) {
  log('error', 'DISCORD_TOKEN is missing. Put it in the settings file and start Sage again.');
  process.exit(78);
}
const env: Env = {
  token,
  db: read('SAGE_DB') ?? 'data/sage.db',
  openrouter: read('OPENROUTER_API_KEY'),
  openai: read('OPENAI_API_KEY'),
  typesafe: read('TYPESAFE_API_KEY'),
  gemini: read('GEMINI_API_KEY'),
  geminiPaid: yes('GEMINI_PAID'),
  anthropic: read('ANTHROPIC_API_KEY'),
  deepseek: read('DEEPSEEK_API_KEY'),
  kimi: read('MOONSHOT_API_KEY'),
  aiUrl: read('AI_URL'),
  aiKey: read('AI_KEY'),
  aiPrice: read('AI_PRICE'),
  aiPrivate: yes('AI_PRIVATE'),
  model: read('AI_MODEL'),
  judgeModel: read('AI_JUDGE_MODEL'),
  rulesModel: read('AI_RULES_MODEL'),
  dailyLimit: Number(read('AI_DAILY_LIMIT') ?? 1) || 0,
  twitchId: read('TWITCH_CLIENT_ID'),
  twitchSecret: read('TWITCH_CLIENT_SECRET'),
  discord: read('SAGE_TEST_DISCORD'), // only for testing the installer
};

const { start } = await import('./start.ts');
const running = await start(env, (message) => {
  log('error', message);
  process.exit(78); // tells systemd not to keep restarting
}).catch((error) => {
  log('error', error.status === 401 ? 'Discord rejected DISCORD_TOKEN. Copy it again from the Bot page of the developer portal.' : 'could not start', error);
  process.exit(error.status === 401 ? 78 : 1);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    log('info', 'stopping');
    running.stop();
    process.exit(0);
  });
process.on('unhandledRejection', (error) => log('error', 'unexpected problem', error));
