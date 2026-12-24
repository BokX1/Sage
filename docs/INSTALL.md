# Install and look after Sage

## 1. Create the bot

1. Open the [Discord developer portal](https://discord.com/developers/applications) and create an application.
2. On the **Bot** page, turn on **Server Members Intent** and **Message Content Intent**. Sage can't start without them.
3. On the same page, press **Reset Token** and copy the token. Treat it like a password.

## 2. Run the installer

On the server:

```bash
curl -fsSL https://raw.githubusercontent.com/BokX1/Sage/master/install.sh | sudo bash
```

It asks for the token, and for an optional AI key. It then sets up:

- a private copy of Node 24 in `/opt/sage`, checked against a known fingerprint
- a system service called `sage` that starts with the server, runs as its own user, and may use 128MB of memory
- your settings in `/etc/sage/sage.env`, readable only by root
- the database and backups in `/var/lib/sage`

It needs Ubuntu 20.04 or Oracle Linux 8, or newer. No ports need to be open.

## 3. Invite it

The installer prints an invite link. You can also find it with `sage logs`.

In **Server Settings → Roles**, drag the Sage role above the roles it should manage. Discord never lets a bot act on someone whose role is higher than its own.

Then run `/setup`. It creates a private staff channel and a log channel, and turns on sensible filters.

## Looking after it

| Command | What it does |
| --- | --- |
| `sage status` | Is it running, and how much memory does it use |
| `sage logs -f` | Follow the log |
| `sudo sage config` | Change the token or AI keys |
| `sudo sage update` | Install the newest version. If it can't connect, Sage goes back by itself |
| `sudo sage rollback` | Go back to the version before the last update |
| `sudo sage backup` | Save a copy of the database now. This also happens every day, and the last 10 are kept |
| `sudo sage restore <file>` | Put a saved copy back |
| `sudo sage uninstall` | Remove Sage. Add `--purge` to delete its data too |

Backups stay on the same server. Copy `/var/lib/sage/backups` somewhere else now and then.

## AI keys

All are optional, and one is enough. Add them with `sudo sage config`. If a name is not in the file yet, add a line for it.

| Key | Talking to Sage | Your own rules | Good to know |
| --- | --- | --- | --- |
| `OPENROUTER_API_KEY` | Free models | Yes, paid | Hundreds of models with one key |
| `OPENAI_API_KEY` | Paid | Yes, paid | Also turns on general harm detection, which is free |
| `ANTHROPIC_API_KEY` | Paid | Yes, paid | Claude. Checking rules costs more, because Claude has no decision model |
| `DEEPSEEK_API_KEY` | Paid | No | May train on what it receives |
| `MOONSHOT_API_KEY` | Paid | No | Kimi. May train on what it receives |
| `AI_URL` and `AI_MODEL` | Yes | No | Any other provider, or your own server |
| `TYPESAFE_API_KEY` | No | Yes, paid | Directly from the makers of the Jev model |
| `GEMINI_API_KEY` | No | Yes, paid | Only used with `GEMINI_PAID=1`, because Google trains on what its free tier receives |

The cheapest full setup is one OpenRouter key with a little credit. To add harm detection and still talk for free, add an OpenAI key and set `AI_MODEL=openrouter/free`.

**Choosing models.** `AI_MODEL` talks to staff, `AI_RULES_MODEL` checks messages against your rules, and `AI_JUDGE_MODEL` takes a second look at unclear ones. The name picks the provider: `claude-opus-5-6` goes to Claude, `deepseek-v4-pro` to DeepSeek, and a name with a slash, like `z-ai/glm-5.3`, to OpenRouter. Changing the model that checks rules starts every rule's record again.

**Any other provider.** Set `AI_URL` to its address, `AI_KEY` if it needs one, and `AI_MODEL`. It must offer [Open Responses](https://www.openresponses.org) (`/v1/responses`), the shared standard that grew out of OpenAI's API, or Claude's format (an address with `anthropic` in it). Add `AI_PRICE`, like `0.5/2`, so the daily limit is right. Without it, Sage assumes a high price and stops early. A provider that offers neither format can usually be used through OpenRouter.

**Members' messages.** They only go to providers that promise not to train on them. DeepSeek, Kimi and `AI_URL` are left out until you set `AI_PRIVATE=1`. Do that only if you have such an agreement, or run the model yourself. Until then they receive what staff write to Sage and the server details needed to answer. The same goes for free models.

Two limits protect you from surprises: `AI_DAILY_LIMIT` for the whole bot, and the setting `ai.daily_cents` for each server.

## Running it without the installer

With Node 24 or newer, on any system:

```bash
git clone https://github.com/BokX1/Sage.git && cd Sage
cp .env.example .env   # then add your token
npm start
```

## When something is wrong

- **It does not start:** `sage logs` says why. The usual causes are a wrong token or an intent that is off.
- **"I need the … permission":** give it to the Sage role in Server Settings.
- **"has a role as high as mine or higher":** drag the Sage role up.
- **Commands don't show up:** restart Discord. New commands can take a minute.
- **Reddit alerts fail:** Reddit limits how often servers may ask. Sage keeps trying, less and less often.
