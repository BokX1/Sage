<a id="top"></a>

<h1 align="center">⚙️ How Sage works</h1>

<p align="center">
  <img src="art/sprig.svg" alt="" width="240"><br>
  <a href="#one-definition">Features</a> ·
  <a href="#judged">Messages</a> ·
  <a href="#ai-rules">AI rules</a> ·
  <a href="#talking">Talking to Sage</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="#code">The code</a>
</p>

<a id="one-definition"></a>

## 🧩 One definition per feature

Every feature is an *action*: a name, who may use it, its options, and what it does. That one definition becomes everything else.

```mermaid
flowchart LR
    classDef one fill:#7c9f35,stroke:#2d5016,stroke-width:2px,color:#111
    classDef out fill:#d7e8a8,stroke:#4a7c23,stroke-width:2px,color:#111
    classDef safe fill:#f0d8a8,stroke:#9b6a1d,stroke-width:2px,color:#111
    classDef keep fill:#b9d7f4,stroke:#356b95,stroke-width:2px,color:#111

    A(["One action"]):::one
    A --> B["Ways to ask<br/>slash command · tool the AI may propose"]:::out
    A --> C["Before it happens<br/>permission check · preview"]:::safe
    A --> D["After it happened<br/>log entry · undo"]:::keep
```

A shortened example from [tools.ts](../src/tools.ts):

```ts
action('reply remove', 'admin', 'Remove an automatic reply or custom command', { when: 'text! Name or words' }, (c, a) => {
  c.need('reply', a.when, 'reply');
  c.drop('reply', a.when); // remembers the old value, so Undo works
  return `Removed the reply for "${a.when}"`;
});
```

> [!TIP]
> To add a feature, add an action and a test, then run `node scripts/check-docs.mjs --write`.

<a id="judged"></a>

## 🔍 How a message is judged

The cheapest check goes first, and only the few messages that are unclear or about to be punished get the expensive one.

<p align="center">
  <img src="art/path.svg" alt="A message passes Discord AutoMod, local filters, a decision model and sometimes a second opinion. Then code decides what happens." width="100%">
</p>

1. **Discord AutoMod** blocks messages before they appear. Manage it with `/automod add`.
2. **Local filters** on your server: words, links, spam, known scam images and more.
3. **The decision model** (Jev, or one from OpenAI or Google) answers one yes-or-no question per rule, with how sure it is. It sees only what a rule covers, and never messages from staff.
4. **A reasoning model** gives a second opinion, only when the answer is unclear or a rule wants to act.
5. **Code decides** what happens. A model never picks the punishment.

> [!NOTE]
> If AI fails, runs out of budget or gives a strange answer, steps 1 and 2 keep working and nobody is punished because of the error.

<a id="ai-rules"></a>

## 🌿 How an AI rule earns its power

<p align="center">
  <img src="art/trust.svg" alt="Three steps: Watch, Suggest, Act. 149 right answers in a row and an admin's yes unlock Act. If staff reverse 3 of its last 50 actions, the rule goes back to Suggest." width="100%">
</p>

| Step | What the rule may do |
| :--- | :--- |
| 👁️ **Watch** | It only keeps a record. Staff say whether it was right with `/rule review` |
| 💬 **Suggest** | It shows staff a card with buttons |
| ⚡ **Act** | It deletes, warns or times out by itself. It never kicks or bans |

To act, its reviewed record must show with 95% confidence that it is right at least 98% of the time. With no mistakes at all, that takes 149 reviewed calls. An admin must then agree.

Changing the rule's words or the model starts the record again. If staff reverse 3 of its last 50 actions, it goes back to suggesting.

<a id="talking"></a>

## 💬 Talking to Sage

The model gets two tools: `look` reads, `change` proposes. It may use several in one step. Sage runs them itself, so its own code checks every permission.

```mermaid
flowchart LR
    classDef you fill:#7c9f35,stroke:#2d5016,stroke-width:2px,color:#111
    classDef sage fill:#d7e8a8,stroke:#4a7c23,stroke-width:2px,color:#111
    classDef ai fill:#b9d7f4,stroke:#356b95,stroke-width:2px,color:#111

    A["Staff ask<br/>in plain words"]:::you --> M(["AI model"]):::ai
    M -->|look| L["Code reads, as<br/>the person asking"]:::sage
    L --> M
    M -->|change| P["Preview"]:::sage
    P --> Y["Staff press<br/>Apply"]:::you
    Y --> D["Code checks again,<br/>does it and logs it"]:::sage
    D --> U["Done, with<br/>an Undo button"]:::sage
```

**Any AI provider.** Inside, Sage speaks one language: Open Responses, the standard that OpenAI, OpenRouter, DeepSeek, Kimi and others share. Claude has its own, and one small translator covers it. A new provider that speaks either needs only an address and a key, not new code.

**No MCP.** There, the provider's servers would call Sage, which needs an address open to the internet and does not work with every provider.

<a id="privacy"></a>

## 🔒 Privacy

With no AI key, nothing leaves your server except to Discord and the feeds you follow.

| When | What the AI provider receives |
| :--- | :--- |
| Your own rules check a message | The message, up to three earlier messages for context, and the channel name. Usernames and IDs are removed first. Turn the earlier messages off with the `ai.context` setting |
| Staff talk to Sage | What they wrote and what the model looked up. Members' messages in cases are blanked out |

Members' messages never go to free chat models, or to a provider that may train on them, such as DeepSeek or Kimi. On OpenRouter, Sage also asks for hosts that don't collect data.

| What Sage keeps | For how long |
| :--- | :--- |
| Recent messages, so rules can be tried on them | 7 days. Change this with `messages.days`; 0 turns it off |
| The message behind a case | 30 days. Then only a short summary stays |
| Flagged images | Never stored, only a fingerprint |
| Everything about a server that Sage was removed from | 30 days, in case it was a mistake |

Members use `/privacy` to see what is kept about them and to delete it. Cases, notes and recent messages are for staff to decide, or it would be a way around moderation: the member asks with a button, and an admin uses `/forget`. Backups are replaced within about ten days.

The Sage that this project runs has a [privacy policy](https://valkorym.com/sage/privacy/) and [terms](https://valkorym.com/sage/terms/).

<a id="code"></a>

## 💻 The code

| File | What it holds |
| :--- | :--- |
| [main.ts](../src/main.ts), [start.ts](../src/start.ts) | Settings, and putting the pieces together |
| [discord.ts](../src/discord.ts) | Discord's API and live connection, permissions |
| [db.ts](../src/db.ts), [jobs.ts](../src/jobs.ts) | The SQLite file, and work that happens later |
| [actions.ts](../src/actions.ts), [interact.ts](../src/interact.ts) | Actions, undo, slash commands and buttons |
| [moderation.ts](../src/moderation.ts), [filters.ts](../src/filters.ts), [guard.ts](../src/guard.ts), [images.ts](../src/images.ts) | Cases, filters, raids, rescue, snapshots, image fingerprints |
| [providers.ts](../src/providers.ts), [ai.ts](../src/ai.ts), [talk.ts](../src/talk.ts), [rules.ts](../src/rules.ts) | AI providers, calls and budget, talking, AI rules |
| [privacy.ts](../src/privacy.ts) | What members can see and delete, and clearing up after leaving a server |
| [support.ts](../src/support.ts), [tools.ts](../src/tools.ts), [community.ts](../src/community.ts), [feeds.ts](../src/feeds.ts) | Everything else |
| [site](../site) | The website: plain HTML, CSS and one script. It is the `sage/` folder of valkorym.com, where files are kept for a year: raise `?v=` when the CSS or script changes, and rename changed pictures. Each picture with `data-film` has a short silent clip next to it, which plays while it is on screen. Without the clip, or with reduced motion, the picture stays. The chat, the phone and the messages staff swipe through are drawn with CSS |

| Command | What it does |
| :--- | :--- |
| `npm run check` | The type check, the tests, the size limit and the docs check |
| `npm run memory` | Measures memory with 50 busy servers |

The tests talk to a small fake Discord on your own computer, so they need no token. The code must stay under 250,000 tokens, and 150,000 is the goal. Docs don't count.

<p align="right"><a href="README.md">📚 All docs</a> · <a href="#top">⬆️ Back to top</a></p>
