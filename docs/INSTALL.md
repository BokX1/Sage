<a id="top"></a>

<h1 align="center">🚀 Install and look after Sage</h1>

<p align="center">
  <img src="art/sprig.svg" alt="" width="240"><br>
  <a href="#create-the-bot">Create the bot</a> ·
  <a href="#run-the-installer">Install</a> ·
  <a href="#invite-it">Invite</a> ·
  <a href="#looking-after-it">Look after it</a> ·
  <a href="#ai-keys">AI keys</a> ·
  <a href="#when-something-is-wrong">Fix a problem</a>
</p>

```mermaid
flowchart LR
    classDef you fill:#7c9f35,stroke:#2d5016,stroke-width:2px,color:#111
    classDef sage fill:#d7e8a8,stroke:#4a7c23,stroke-width:2px,color:#111
    classDef extra fill:#b9d7f4,stroke:#356b95,stroke-width:2px,color:#111

    A["Create the bot<br/>and copy its token"]:::you --> B["Run the installer<br/>on your server"]:::you
    B --> C["Sage starts and<br/>shows an invite link"]:::sage
    C --> D["Invite it and<br/>run /setup"]:::you
    D --> E["Staff channel, log<br/>and filters are ready"]:::sage
    E -.-> F["Add an AI key,<br/>if you want one"]:::extra
```

<a id="create-the-bot"></a>

## 1️⃣ Create the bot

1. Open the [Discord developer portal](https://discord.com/developers/applications) and create an application.
2. On the **Bot** page, turn on **Server Members Intent** and **Message Content Intent**. Sage can't start without them.
3. On the same page, press **Reset Token** and copy the token.

> [!CAUTION]
> Treat the token like a password. Anyone who has it controls the bot. If it leaks, [do this](../SECURITY.md#token).

<a id="run-the-installer"></a>

## 2️⃣ Run the installer

On the server:

```bash
curl -fsSL https://raw.githubusercontent.com/BokX1/Sage/master/install.sh | sudo bash
```

It asks for the token, and for an optional AI key. It needs Ubuntu 20.04 or Oracle Linux 8, or newer. No ports need to be open.

<details>
<summary><strong>What it puts on your server</strong></summary>

<br>

| Where | What |
| :--- | :--- |
| `/opt/sage` | Sage, and a private copy of Node 24, checked against a known fingerprint |
| `/etc/sage/sage.env` | Your settings, readable only by root |
| `/var/lib/sage` | The database and backups |
| `sage` | A system service that starts with the server, runs as its own user, and may use 128MB of memory |

</details>

<a id="invite-it"></a>

## 3️⃣ Invite it

1. Open the invite link that the installer prints. You can also find it with `sage logs`.
2. In **Server Settings → Roles**, drag the Sage role above the roles it should manage.
3. Run `/setup`. It creates a private staff channel and a log channel, and turns on sensible filters.

> [!IMPORTANT]
> Discord never lets a bot act on someone whose role is higher than its own, so step 2 matters.

<a id="looking-after-it"></a>

## 🔧 Looking after it

| Command | What it does |
| :--- | :--- |
| `sage status` | Is it running, and how much memory does it use |
| `sage logs -f` | Follow the log |
| `sudo sage config` | Change the token or AI keys |
| `sudo sage update` | Install the newest version. If it can't connect, Sage goes back by itself |
| `sudo sage rollback` | Go back to the version before the last update |
| `sudo sage backup` | Save a copy of the database now. This also happens every day, and the last 10 are kept |
| `sudo sage restore <file>` | Put a saved copy back |
| `sudo sage uninstall` | Remove Sage. Add `--purge` to delete its data too |

> [!TIP]
> Backups stay on the same server. Copy `/var/lib/sage/backups` somewhere else now and then.

<a id="ai-keys"></a>

## 🧠 AI keys

All are optional, and one is enough. Add them with `sudo sage config`. If a name is not in the file yet, add a line for it.

| Key | Talking to Sage | Your own rules | Good to know |
| :--- | :--- | :--- | :--- |
| `OPENROUTER_API_KEY` | ✅ Free models | ✅ Paid | Hundreds of models with one key |
| `OPENAI_API_KEY` | ✅ Paid | ✅ Paid | Also turns on general harm detection, which is free |
| `ANTHROPIC_API_KEY` | ✅ Paid | ✅ Paid | Claude. Checking rules costs more, because Claude has no decision model |
| `DEEPSEEK_API_KEY` | ✅ Paid | No | May train on what it receives |
| `MOONSHOT_API_KEY` | ✅ Paid | No | Kimi. May train on what it receives |
| `AI_URL` and `AI_MODEL` | ✅ Yes | No | Any other provider, or your own server |
| `TYPESAFE_API_KEY` | No | ✅ Paid | Directly from the makers of the Jev model |
| `GEMINI_API_KEY` | No | ✅ Paid | Only used with `GEMINI_PAID=1`, because Google trains on what its free tier receives |

> [!TIP]
> The cheapest full setup is one OpenRouter key with a little credit. To add harm detection and still talk for free, add an OpenAI key and set `AI_MODEL=openrouter/free`.

### Choosing models

| Setting | What the model does |
| :--- | :--- |
| `AI_MODEL` | Talks to staff |
| `AI_RULES_MODEL` | Checks messages against your rules |
| `AI_JUDGE_MODEL` | Takes a second look at unclear ones |

The name picks the provider: `claude-opus-5-6` goes to Claude, `deepseek-v4-pro` to DeepSeek, and a name with a slash, like `z-ai/glm-5.3`, to OpenRouter. Changing the model that checks rules starts every rule's record again.

### Any other provider

Set `AI_URL` to its address, `AI_KEY` if it needs one, and `AI_MODEL`. It must offer [Open Responses](https://www.openresponses.org) (`/v1/responses`), the shared standard that grew out of OpenAI's API, or Claude's format (an address with `anthropic` in it). A provider that offers neither format can usually be used through OpenRouter.

Add `AI_PRICE`, like `0.5/2`, so the daily limit is right. Without it, Sage assumes a high price and stops early.

### Members' messages

They only go to providers that promise not to train on them. DeepSeek, Kimi and `AI_URL` are left out until you set `AI_PRIVATE=1`. Until then they receive what staff write to Sage and the server details needed to answer. The same goes for free models.

> [!WARNING]
> Set `AI_PRIVATE=1` only if you have such an agreement, or run the model yourself.

### Spending limits

Two limits protect you from surprises: `AI_DAILY_LIMIT` for the whole bot, and the setting `ai.daily_cents` for each server.

<a id="without-the-installer"></a>

## 💻 Running it without the installer

With Node 24 or newer, on any system:

```bash
git clone https://github.com/BokX1/Sage.git && cd Sage
cp .env.example .env   # then add your token
npm start
```

<a id="when-something-is-wrong"></a>

## 🆘 When something is wrong

| What you see | What to do |
| :--- | :--- |
| It does not start | `sage logs` says why. The usual causes are a wrong token or an intent that is off |
| "I need the … permission" | Give it to the Sage role in Server Settings |
| "has a role as high as mine or higher" | Drag the Sage role up |
| Commands don't show up | Restart Discord. New commands can take a minute |
| Reddit alerts fail | Reddit limits how often servers may ask. Sage keeps trying, less and less often |

<p align="right"><a href="README.md">📚 All docs</a> · <a href="#top">⬆️ Back to top</a></p>
