<a id="top"></a>

<p align="center">
  <img src="docs/art/hero.svg" alt="Sage. Discord moderation you can talk to." width="100%">
</p>

<p align="center">
  <strong>A complete Discord moderation bot that you run on your own small server.</strong><br>
  Staff can use commands, or just talk to it.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-0.1.0--alpha.1-4a7c23?style=for-the-badge&labelColor=1a2e12" alt="Version 0.1.0-alpha.1">
  <a href="https://github.com/BokX1/Sage/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/BokX1/Sage/ci.yml?style=for-the-badge&label=Build&labelColor=1a2e12" alt="Build status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-4a7c23?style=for-the-badge&labelColor=1a2e12" alt="MIT license"></a>
  <a href="https://github.com/BokX1/Sage/stargazers"><img src="https://img.shields.io/github/stars/BokX1/Sage?style=for-the-badge&logo=github&color=4a7c23&labelColor=1a2e12" alt="Stars"></a>
  <img src="https://img.shields.io/github/last-commit/BokX1/Sage?style=for-the-badge&color=4a7c23&labelColor=1a2e12" alt="Last commit">
</p>

<p align="center">
  <strong><a href="https://valkorym.com/sage/">✨ Website</a></strong> ·
  <strong><a href="#install">🚀 Install</a></strong> ·
  <strong><a href="#different">🌿 What makes it different</a></strong> ·
  <strong><a href="#features">🧰 Features</a></strong> ·
  <strong><a href="#cost">💸 Cost</a></strong> ·
  <strong><a href="docs/README.md">📚 Docs</a></strong>
</p>

<p align="center">
  <img src="docs/art/talk.svg" alt="A moderator writes: Sage, be stricter about scam links in #trading, but not for Trusted. Sage shows the new filter, what it would have caught in the last 7 days, and three buttons: Apply, Edit, Cancel." width="100%">
</p>

> **"Sage, be stricter about scam links in #trading, but not for Trusted."**
>
> Sage shows what will change and what it would have caught last week. Nothing happens until you press Apply.

> [!NOTE]
> **Sage is in alpha.** There may be bugs, and things may still change between updates. Try it on a small server first, and [tell us](https://github.com/BokX1/Sage/issues) what goes wrong.

<a id="different"></a>

## 🌿 What makes it different

### AI earns its power

An AI rule starts by watching. Then it may suggest. It may act alone only after enough correct calls to prove it is at least 98% right, and only when an admin agrees. If staff keep reversing it, it goes back to suggesting. AI never kicks or bans by itself.

<p align="center">
  <img src="docs/art/trust.svg" alt="Three steps: Watch, Suggest, Act. 149 right answers in a row and an admin's yes unlock Act. If staff reverse 3 of its last 50 actions, the rule goes back to Suggest." width="100%">
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>⚖️ It remembers like a court</strong><br>
      Cases cite similar past cases, and admins are told privately when similar cases got different punishments.
    </td>
    <td width="50%" valign="top">
      <strong>🚑 It rescues hacked members</strong><br>
      A stolen account that posts scams is paused, its posts are removed, and the member gets steps to recover it. Nobody is banned automatically.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>🤝 It is fair</strong><br>
      Members get a clear reason and an appeal button. Where possible, someone else decides the appeal.
    </td>
    <td width="50%" valign="top">
      <strong>👀 You can see before you apply</strong><br>
      Rules and filters are tried on recent messages before they go live, and almost every change has an Undo button.
    </td>
  </tr>
</table>

### The cheapest check goes first

Discord's AutoMod and Sage's own filters come before any AI. A second, slower model is asked only when the first is unsure or a rule wants to act. If AI fails, the filters keep working and nobody is punished because of the error. [How a message is judged](docs/HOW-IT-WORKS.md#judged) has the details.

<p align="center">
  <img src="docs/art/path.svg" alt="A message passes Discord AutoMod, local filters, a decision model and sometimes a second opinion. Then code decides what happens." width="100%">
</p>

<a id="features"></a>

## 🧰 Everything else you expect

<table>
  <tr>
    <td width="33%" valign="top"><strong>🔨 Moderation</strong><br>Warnings, timeouts, bans, cases, notes, reports and appeals</td>
    <td width="33%" valign="top"><strong>🧹 Filters</strong><br>15 kinds, from words, links and spam to known scam images</td>
    <td width="33%" valign="top"><strong>🛡️ Protection</strong><br>Raids, rogue staff, verification, and server snapshots</td>
  </tr>
  <tr>
    <td width="33%" valign="top"><strong>🎫 Support</strong><br>Tickets, forms and suggestions</td>
    <td width="33%" valign="top"><strong>🌱 Community</strong><br>Welcomes, role buttons, levels, starboard, polls, giveaways, birthdays and temporary voice channels</td>
    <td width="33%" valign="top"><strong>📣 Posts and alerts</strong><br>Custom commands, scheduled posts, and alerts for YouTube, Twitch, Reddit and RSS</td>
  </tr>
</table>

<p align="center"><strong><a href="docs/COMMANDS.md">💬 See every command and setting</a></strong></p>

<a id="install"></a>

## 🚀 Install

You need a Linux server with Ubuntu or Oracle Linux (x64 or ARM, 1GB of memory is enough) and a [Discord bot token](docs/INSTALL.md#create-the-bot).

```bash
curl -fsSL https://raw.githubusercontent.com/BokX1/Sage/master/install.sh | sudo bash
```

Then invite the bot with the link the installer shows, and run `/setup` in Discord.

> [!TIP]
> No AI key is needed to start. You can add one later with `sudo sage config`.

The [install guide](docs/INSTALL.md) has the details, and helps when something is wrong.

<a id="cost"></a>

## 💸 What it costs

| | Price | What you get |
| :--- | :--- | :--- |
| 🌱&nbsp;**No&nbsp;AI** | Free | Every command, filter, protection and community feature |
| 🌿&nbsp;**Free&nbsp;AI** | Free, with daily limits set by the provider | Also talking to Sage, and general harm detection |
| 🌳&nbsp;**Full&nbsp;AI** | You pay the AI provider | Also your own rules in plain words, checked on every message |

Bring a key from OpenAI, Claude, DeepSeek, Kimi or OpenRouter, or point Sage at any other provider or your own server. [AI keys](docs/INSTALL.md#ai-keys) shows what each one can do.

> [!NOTE]
> With full AI, checking 10,000 messages costs roughly **$0.07 with one rule** and **$0.25 with five**. Messages that need a closer look cost a little more. These are estimates from the size of each request and the listed price of the default model, Jev on OpenRouter. You set a daily limit, and when it is reached everything except AI keeps working.

<a id="small"></a>

## 🍃 Small on purpose

<table align="center">
  <tr>
    <td align="center" width="20%"><strong>1</strong><br>process</td>
    <td align="center" width="20%"><strong>1</strong><br>database file</td>
    <td align="center" width="20%"><strong>0</strong><br>open ports</td>
    <td align="center" width="20%"><strong>0</strong><br>runtime packages</td>
    <td align="center" width="20%"><strong>128MB</strong><br>of memory at most</td>
  </tr>
</table>

No Docker and no dashboard. Everything is built on Node 24 itself.

<p align="center">
  <img src="https://skillicons.dev/icons?i=ts,nodejs,sqlite,discord,linux" alt="TypeScript, Node.js, SQLite, Discord and Linux">
</p>

<a id="documentation"></a>

## 📚 Documentation

| Document | What is inside |
| :--- | :--- |
| [📚 Start here](docs/README.md) | The shortest path for what you want to do |
| [🚀 Install](docs/INSTALL.md) | Create the bot, install it, update it, back it up, and choose AI keys |
| [💬 Commands and settings](docs/COMMANDS.md) | Everything Sage can do, and who may use it |
| [⚙️ How it works](docs/HOW-IT-WORKS.md) | How messages are judged, privacy, and working on the code |
| 🛟 Guides | [Stop a Discord raid](https://valkorym.com/sage/guides/stop-discord-raid/) · [Help a hacked member](https://valkorym.com/sage/guides/hacked-discord-account/) · [Compare self-hosted bots](https://valkorym.com/sage/guides/self-hosted-discord-bots/) |
| [✅ Discord developer portal](docs/DISCORD-PORTAL.md) | What to fill in, and how to get a public Sage approved |
| [🔒 Security](SECURITY.md) | What protects your server, and how to report a problem |
| [📝 Changelog](CHANGELOG.md) | What changed |

<a id="community"></a>

## 🌟 Community

Thank you to everyone who has helped build Sage.

<a href="https://github.com/BokX1/Sage/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=BokX1/Sage" alt="Sage contributors">
</a>

<p align="center">
  <img src="docs/art/sprig.svg" alt="" width="240"><br>
  <a href="CODE_OF_CONDUCT.md">Code of conduct</a> · <a href="SECURITY.md">Security</a> · <a href="https://valkorym.com/sage/terms/">Terms</a> · <a href="https://valkorym.com/sage/privacy/">Privacy</a> · <a href="LICENSE">MIT license</a> · <a href="#top">⬆️ Back to top</a>
</p>
