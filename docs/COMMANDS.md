<a id="top"></a>

<!-- Made by "node scripts/check-docs.mjs --write". Do not edit by hand. -->

<h1 align="center">💬 Commands and settings</h1>

<p align="center">
  <img src="art/sprig.svg" alt="" width="240"><br>
  <strong>106 commands and 47 settings</strong><br>
  <a href="#everyone">👋 Everyone</a> ·
  <a href="#moderators">🔨 Moderators</a> ·
  <a href="#admins">🛠️ Admins</a> ·
  <a href="#owner">👑 Owner</a> ·
  <a href="#settings">⚙️ Settings</a>
</p>

> [!TIP]
> Staff can also ask for any of these in plain words: "Sage, lock this channel".

Options in **bold** are required. The owner can change who may use a command with `/access set`.

<a id="everyone"></a>

## 👋 Everyone

| Command | What it does | Options |
| :--- | :--- | :--- |
| `/afk` | Tell people that you are away | why |
| `/birthday remove` | Forget your birthday |  |
| `/birthday set` | Save your birthday; the year is never asked | **day**, **month** |
| `/help` | Show what Sage can do for you |  |
| `/highlight add` | Get a private message when a word is used | **word** |
| `/highlight remove` | Stop following a word | **word** |
| `/invites` | Show how many people a member has invited | who |
| `/level rewards` | Show the roles you can earn |  |
| `/level show` | Show a member’s level | who |
| `/level top` | Show the most active members |  |
| `/privacy` | See what I keep about you, and delete it |  |
| `/remind add` | Get a reminder | **in**, **text** |
| `/remind list` | Show your reminders |  |
| `/remind remove` | Cancel a reminder | **id** |
| `/reply list` | Show the custom commands |  |
| `/report` | Tell staff about a member | **who** |
| `/suggest` | Suggest something for the server | **idea** |

<p align="right"><a href="README.md">📚 All docs</a> · <a href="#top">⬆️ Back to top</a></p>

<a id="moderators"></a>

## 🔨 Moderators

| Command | What it does | Options |
| :--- | :--- | :--- |
| `/automod list` | Show Discord’s own AutoMod rules |  |
| `/ban` | Ban someone, for good or for a while | **who**, why, for, delete_days |
| `/case list` | Show recent cases | who, by |
| `/case reason` | Correct the reason of a case | **id**, **why** |
| `/case search` | Find past cases about something | **text** |
| `/case show` | Show one case | **id** |
| `/changes` | Show what was changed lately, and by whom | by |
| `/delete` | Delete one message | **message** |
| `/escalate list` | Show the escalation steps |  |
| `/feed list` | Show what is being followed |  |
| `/filter add` | Add a filter that checks every message | **type**, block, allow, limit, within, then, for, only, skip, ignore |
| `/filter edit` | Change a filter | **id**, block, allow, limit, within, then, for, only, skip, ignore |
| `/filter list` | Show the filters |  |
| `/filter remove` | Delete a filter | **id** |
| `/filter switch` | Turn a filter on or off | **id**, **on** |
| `/form list` | Show the forms |  |
| `/giveaway end` | End a giveaway now, or draw new winners if it is over | **id** |
| `/giveaway start` | Start a giveaway | **prize**, **for**, winners, role, channel |
| `/history` | Show a member’s cases and notes | **who** |
| `/image list` | Show blocked image fingerprints |  |
| `/image unblock` | Allow a blocked image again | **id** |
| `/kick` | Remove a member; they can join again | **who**, why |
| `/lock` | Stop members from posting in a channel | channel, why |
| `/nick` | Change or clear a nickname | **who**, name |
| `/note add` | Keep a private note about a member | **who**, **text** |
| `/note remove` | Delete a note | **id** |
| `/poll` | Start a poll | **question**, **answers**, hours, several, channel |
| `/post scheduled` | Show scheduled posts |  |
| `/purge` | Delete recent messages in a channel | **count**, who, contains, only, channel |
| `/raid end` | End raid mode and open invites again |  |
| `/restore` | Give a rescued member their access back | **who** |
| `/role give` | Give a member a role, for good or for a while | **who**, **role**, for |
| `/role take` | Take a role away from a member | **who**, **role** |
| `/rule add` | Add a rule in plain words, judged by AI | text, type, then, for, only, skip, ignore |
| `/rule edit` | Change an AI rule | **id**, text, then, for, only, skip, ignore |
| `/rule list` | Show the AI rules and their records |  |
| `/rule mode` | Choose how much freedom an AI rule has | **id**, **mode** |
| `/rule remove` | Delete an AI rule | **id** |
| `/rule review` | Check what an AI rule found, so it can prove itself | **id** |
| `/settings` | Show the server settings | group |
| `/slowmode` | Limit how often members can post | **for**, channel |
| `/softban` | Kick a member and delete their last day of messages | **who**, why |
| `/status` | Show how Sage is doing and what AI costs today |  |
| `/suggestion` | Accept or decline a suggestion | **id**, **answer**, why |
| `/ticket close` | Close this ticket |  |
| `/timeout` | Stop a member from talking for a while | **who**, **for**, why |
| `/unban` | Lift a ban | **who**, why |
| `/undo` | Undo a change that Sage made | id |
| `/unlock` | Open a locked channel again | channel |
| `/untimeout` | End a timeout early | **who**, why |
| `/warn` | Warn a member | **who**, why |

<p align="right"><a href="README.md">📚 All docs</a> · <a href="#top">⬆️ Back to top</a></p>

<a id="admins"></a>

## 🛠️ Admins

| Command | What it does | Options |
| :--- | :--- | :--- |
| `/access list` | Show commands with changed access |  |
| `/automod add` | Add a Discord AutoMod rule, which blocks messages before they appear | **name**, **type**, words, mentions, timeout |
| `/automod remove` | Delete a Discord AutoMod rule | **name** |
| `/automod switch` | Turn a Discord AutoMod rule on or off | **name**, **on** |
| `/clean set` | Delete messages in a channel after some time | **after**, channel |
| `/clean stop` | Stop deleting old messages in a channel | channel |
| `/counter add` | Show a live number as a channel name | **what**, name |
| `/escalate add` | Act automatically after a number of warnings | **warnings**, **then**, for, within |
| `/escalate remove` | Remove an escalation step | **warnings** |
| `/feed add` | Post new videos, streams, Reddit posts or RSS entries | **kind**, **source**, channel, text, ping |
| `/feed remove` | Stop following something | **id** |
| `/forget` | Delete everything I keep about a member, for a privacy request | **who** |
| `/form create` | Make a form, for example for staff applications | **name**, **questions**, **to**, role, channel |
| `/form remove` | Stop accepting answers to a form | **id** |
| `/level reward` | Give a role at a level | **level**, role |
| `/level set` | Set a member’s level | **who**, **level** |
| `/lockdown` | Lock every open channel, or open them again | **state** |
| `/massban` | Ban many accounts at once | **who**, why, delete_days |
| `/post cancel` | Cancel a scheduled post | **id** |
| `/post edit` | Change a message that Sage posted | **message**, **text**, title, color, image, ping |
| `/post schedule` | Post something later, once or again and again | **text**, title, color, image, ping, channel, at, in, every |
| `/post send` | Post an announcement or embed | **text**, title, color, image, ping, channel, publish |
| `/post sticky` | Keep a message at the bottom of a channel | **text**, title, color, image, ping, channel |
| `/post unstick` | Stop keeping a message at the bottom | channel |
| `/raid ban` | Ban every account that joined during the current raid |  |
| `/reply add` | Answer automatically, or make a custom command | **when**, **text**, match |
| `/reply remove` | Remove an automatic reply or custom command | **when** |
| `/role panel` | Post buttons that let members pick their own roles | **roles**, text, one, channel |
| `/role reaction` | Give a role to members who react to a message | **message**, **emoji**, **role** |
| `/set` | Change a server setting | **name**, value |
| `/setup` | Set up private staff channels and sensible filters |  |
| `/snapshot list` | Show saved snapshots |  |
| `/snapshot take` | Save the server’s roles and channels now |  |
| `/ticket panel` | Post a button that opens private tickets | channel, text, label |
| `/verify` | Post a button that gives members a role when they verify | **role**, channel, question, answer |

<p align="right"><a href="README.md">📚 All docs</a> · <a href="#top">⬆️ Back to top</a></p>

<a id="owner"></a>

## 👑 Owner

| Command | What it does | Options |
| :--- | :--- | :--- |
| `/access reset` | Put a command’s access back to normal | **command** |
| `/access set` | Choose who can use a command | **command**, level, role |
| `/snapshot restore` | Bring back deleted roles and channels | id |

<p align="right"><a href="README.md">📚 All docs</a> · <a href="#top">⬆️ Back to top</a></p>

<a id="settings"></a>

## ⚙️ Settings

Change them with `/set`, or by asking Sage.

| Setting | What it is | Default |
| :--- | :--- | :--- |
| `log.mod` | Where cases and changes are logged |  |
| `log.messages` | Where edited and deleted messages are logged |  |
| `log.members` | Where joins, leaves and role changes are logged |  |
| `log.server` | Where channel, role and server changes are logged |  |
| `log.voice` | Where voice joins and leaves are logged |  |
| `staff.channel` | Private channel where reports, appeals and alerts wait for staff |  |
| `staff.admin_channel` | Private channel for admins only: fairness notes and rogue staff alerts (owner only) |  |
| `staff.mods` | Extra roles that count as moderators (owner only) | none |
| `staff.admins` | Extra roles that count as admins (owner only) | none |
| `messages.days` | Days to keep messages for rule previews | 7 |
| `cases.dm` | Tell members privately why they were warned, timed out, kicked or banned | yes |
| `appeals.on` | Let members appeal | yes |
| `ai.daily_cents` | Most US cents this server may spend on AI per day (owner only) | 50 |
| `raid.joins` | Joins within raid.within that count as a raid; 0 turns this off | 10 |
| `raid.within` | How close together those joins are | 30s |
| `raid.action` | During a raid: only alert staff, pause invites, or also kick new joiners | pause |
| `join.min_age` | Youngest account allowed to join without a check |  |
| `join.action` | What happens to accounts younger than join.min_age | alert |
| `rescue.on` | Pause accounts that look hacked instead of punishing them | yes |
| `guard.limit` | Channel or role deletions, kicks and bans one staff member may do per minute; 0 turns this off (owner only) | 8 |
| `guard.trusted` | People whose actions are never counted, besides the owner (owner only) | none |
| `ai.context` | Also show the AI the three messages before, with names removed | yes |
| `tickets.role` | Role that is called into new tickets |  |
| `tickets.log` | Where closed tickets are saved |  |
| `suggestions.channel` | Where members’ suggestions are posted |  |
| `time.zone` | Time zone for schedules and birthdays, like Europe/Berlin | UTC |
| `welcome.channel` | Where new members are welcomed |  |
| `welcome.text` | Welcome text; {user}, {name}, {server} and {count} are filled in | Welcome {user}! You are member number {count}. |
| `welcome.dm` | Private message for new members |  |
| `goodbye.channel` | Where leaving members are mentioned |  |
| `goodbye.text` | Goodbye text | {name} left the server. |
| `roles.join` | Roles every new member gets | none |
| `roles.bots` | Roles every new bot gets | none |
| `roles.voice` | Role members have while they are in a voice channel |  |
| `roles.restore` | Give returning members their old roles back, except staff roles | no |
| `replies.prefix` | Sign in front of custom commands | ! |
| `levels.on` | Members earn levels by talking | no |
| `levels.channel` | Where new levels are announced; empty means where they happen |  |
| `levels.announce` | Announce new levels | yes |
| `levels.skip` | Channels that earn nothing | none |
| `stars.channel` | Where popular messages are collected |  |
| `stars.emoji` | Reaction that counts | ⭐ |
| `stars.count` | Reactions needed | 3 |
| `birthdays.channel` | Where birthdays are announced |  |
| `birthdays.role` | Role for people whose birthday it is |  |
| `birthdays.text` | Birthday text | 🎂 Happy birthday, {user}! |
| `voice.create` | Joining this voice channel creates a temporary one |  |

<p align="right"><a href="README.md">📚 All docs</a> · <a href="#top">⬆️ Back to top</a></p>
