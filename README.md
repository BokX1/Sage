# Sage

A complete Discord moderation bot that you run on your own small server. Staff can use commands, or just talk to it.

> **Sage, be stricter about scam links in #trading, but not for Trusted.**
>
> Sage shows what will change, what it would have caught last week, and three buttons: Apply, Edit, Cancel.

## What makes it different

- **AI earns its power.** An AI rule starts by watching. Then it may suggest. It may act alone only after enough correct calls to prove it is at least 98% right, and only when an admin agrees. If staff keep reversing it, it goes back to suggesting. AI never kicks or bans by itself.
- **It remembers like a court.** Cases cite similar past cases, and admins are told privately when similar cases got different punishments.
- **It rescues hacked members.** A stolen account that posts scams is paused, its posts are removed, and the member gets steps to recover it. Nobody is banned automatically.
- **It is fair.** Members get a clear reason and an appeal button. Where possible, someone else decides the appeal.
- **You can see before you apply.** Rules and filters are tried on recent messages before they go live, and almost every change has an Undo button.

It also does what you expect from a big moderation bot: warnings, timeouts, bans, cases, 15 kinds of filters, raid and rogue staff protection, server snapshots, verification, tickets, reports, forms, suggestions, welcomes, role buttons, custom commands, scheduled posts, levels, starboard, polls, giveaways, birthdays, temporary voice channels, and alerts for YouTube, Twitch, Reddit and RSS. See [every command and setting](docs/COMMANDS.md).

## Install

You need a Linux server with Ubuntu or Oracle Linux (x64 or ARM, 1GB of memory is enough) and a [Discord bot token](docs/INSTALL.md#1-create-the-bot).

```bash
curl -fsSL https://raw.githubusercontent.com/BokX1/Sage/master/install.sh | sudo bash
```

Then invite the bot with the link the installer shows, and run `/setup` in Discord. The [install guide](docs/INSTALL.md) has the details.

## What it costs

| | Price | What you get |
| --- | --- | --- |
| No AI | Free | Every command, filter, protection and community feature |
| Free AI | Free, with daily limits set by the provider | Also talking to Sage, and general harm detection |
| Full AI | You pay the AI provider | Also your own rules in plain words, checked on every message |

Bring a key from OpenAI, Claude, DeepSeek, Kimi or OpenRouter, or point Sage at any other provider or your own server. [AI keys](docs/INSTALL.md#ai-keys) shows what each one can do.

With full AI, checking 10,000 messages costs roughly $0.07 with one rule and $0.25 with five. Messages that need a closer look cost a little more. These are estimates from the size of each request and the listed price of the default model, Jev on OpenRouter. You set a daily limit, and when it is reached everything except AI keeps working.

## Small on purpose

One process, one database file, no open ports, no Docker and no dashboard. It has no runtime packages at all: everything is built on Node 24 itself. The service may use at most 128MB of memory.

## More

- [Install, update, back up](docs/INSTALL.md)
- [Commands and settings](docs/COMMANDS.md)
- [How it works, privacy, and working on the code](docs/HOW-IT-WORKS.md)
- [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [MIT license](LICENSE)
