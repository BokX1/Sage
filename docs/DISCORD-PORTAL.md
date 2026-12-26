<a id="top"></a>

<h1 align="center">✅ Discord developer portal</h1>

<p align="center">
  <img src="art/sprig.svg" alt="" width="240"><br>
  <a href="#fields">Fields to fill in</a> ·
  <a href="#install">Install link</a> ·
  <a href="#intents">Intents</a> ·
  <a href="#before">Before you apply</a>
</p>

This page is for whoever runs a public Sage. For a bot in your own server, the [install guide](INSTALL.md#create-the-bot) is enough.

| When | What Discord asks for |
| :--- | :--- |
| From the first server | A privacy policy, and an easy way for people to have their data deleted |
| To grow past 100 servers | [App verification](https://support-dev.discord.com/hc/en-us/articles/23926564536471-How-Do-I-Get-My-App-Verified): the checklist in the portal, and an identity check of the team's owner |
| Once 10,000 people can see the bot | A [review of its intents](https://docs.discord.com/developers/gateway/getting-started-with-privileged-intent-review), again every year. You have 90 days to apply |

<a id="fields"></a>

## 📝 Fields to fill in

Open your app in the [developer portal](https://discord.com/developers/applications). Everything here fits Discord's limits.

**General Information → Description**

```text
Moderation you can talk to. Tell Sage what you want in plain words, see exactly what will change, then press Apply. Almost everything has an Undo.

Filters, cases, appeals, raid protection and rescue for hacked accounts. Free and open source.
```

**General Information → Tags**

```text
moderation
automod
anti-raid
security
open source
```

**General Information → Terms of Service URL**

```text
https://valkorym.com/sage/terms/
```

**General Information → Privacy Policy URL**

```text
https://valkorym.com/sage/privacy/
```

| Picture | File |
| :--- | :--- |
| App icon, 1024 × 1024 | [app-icon.png](art/app-icon.png) |
| Bot → Banner, 1360 × 480 | [app-banner.png](art/app-banner.png) |

> [!IMPORTANT]
> Those two addresses describe the Sage that this project runs. If you run your own copy for other people, publish your own versions. You may copy [ours](../site) and change them.

**Discovery → Summary**, after verification

```text
Look after your server by talking to it. Sage shows every change before it happens, rescues hacked members, and gives everyone a fair appeal.
```

<a id="install"></a>

## 🔗 Install link

On the **Installation** page, choose **Guild Install** only, then set the default install settings:

| Setting | Value |
| :--- | :--- |
| Scopes | `applications.commands` and `bot` |
| Permissions | Everything Sage needs, but never Administrator. As a number: `564446633389302` |

The full link, with your own application ID:

```text
https://discord.com/oauth2/authorize?client_id=YOUR_APP_ID&scope=bot+applications.commands&permissions=564446633389302
```

<a id="intents"></a>

## 🔑 Intents

On the **Bot** page, turn on **Server Members** and **Message Content**. Leave **Presence** off, because Sage doesn't use it.

When Discord asks why, these answers match what the code does.

**Server Members**

```text
Sage is a moderation bot. It uses member join, leave and update events to detect raids (many accounts joining within seconds), to screen new accounts, to assign and restore roles, and to keep the server's join and leave log. It does not build profiles of members and does not store a list of them.
```

**Message Content**

```text
Sage moderates messages automatically. It checks new and edited messages for scam links, spam, invites, mass mentions, blocked words and the server's own written rules, and removes what breaks them. Slash commands can't replace this, because the harmful messages are not commands. Sage's own commands are slash commands.
```

**How the data is stored and protected**

```text
Recent messages are kept for 7 days by default (0 to 14, chosen by the server) so that staff can test a new filter on them before it goes live. A message deleted on Discord is deleted from our database too. The message behind a moderation case is deleted after 30 days. When the bot is removed from a server, all of that server's data is deleted after 30 days. Members can see and delete their data with /privacy, and admins can delete everything about a member with /forget. The database is readable only by the bot's own system account, on a server with no open ports for the bot.
```

**AI**

```text
Message content is never used to train AI models. If a server uses AI rules, a message is sent to an AI provider that has promised not to train on it, after usernames, IDs, email addresses and phone-like numbers are removed. AI can never kick or ban.
```

<a id="before"></a>

## 🔎 Before you apply

- [ ] **The disk is encrypted.** [Discord's developer terms](https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service) ask for encryption of stored data. Sage leaves this to the server it runs on. Many hosts encrypt every disk, but check yours, and then add "on an encrypted disk" to the answer above.
- [ ] **The policy is true for you.** Read the [terms](https://valkorym.com/sage/terms/) and the [privacy policy](https://valkorym.com/sage/privacy/) once in full. They are written in plain words by the project, not by a lawyer.
- [ ] **People can reach you.** Both pages give `contact@valkorym.com`. Send it a test message, and answer privacy requests within 30 days.
- [ ] **The app belongs to a team.** Only a team's owner can do the identity check.
- [ ] **AI providers have agreed.** Don't set `AI_PRIVATE=1` without an agreement that they won't train on messages.

<p align="right"><a href="README.md">📚 All docs</a> · <a href="#top">⬆️ Back to top</a></p>
