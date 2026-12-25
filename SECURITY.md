<a id="top"></a>

<h1 align="center">🔒 Security</h1>

<p align="center">
  <img src="docs/art/sprig.svg" alt="" width="240"><br>
  <a href="#report">Report a problem</a> ·
  <a href="#protects">What protects your server</a> ·
  <a href="#token">If the token leaks</a>
</p>

<a id="report"></a>

## 📨 Reporting a problem

> [!IMPORTANT]
> Please don't open a public issue. Use a [private report on GitHub](https://github.com/BokX1/Sage/security/advisories/new) and describe what you found and how to reproduce it.

Only the newest version gets fixes. Update with `sudo sage update`.

<a id="protects"></a>

## 🛡️ What protects your server

- Permissions are checked by code, on every command and every button, with Discord's own roles. AI can only propose a change. The person who presses Apply must be allowed to make it.
- Nobody can use Sage on someone at or above their own role, or hand out a role with more power than they have.
- Only a staff member's own message to Sage counts as an instruction. Quotes, replies, file names, links and members' messages never do.
- Sage never acts on staff by itself, and AI never kicks or bans.
- The service runs as its own user with no open ports, and can only write to its own folder.
- Feeds can't be used to reach the server's own network.

<a id="token"></a>

## 🚨 If the bot token leaks

Press **Reset Token** in the Discord developer portal at once, then run `sudo sage config` and paste the new one. Use `/changes` to see what was done, and `/undo` to reverse it.

<p align="right"><a href="docs/README.md">📚 All docs</a> · <a href="#top">⬆️ Back to top</a></p>
