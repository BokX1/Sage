# How Sage works

## One definition per feature

Every feature is an *action*: a name, who may use it, its options, and what it does. That one definition becomes the slash command, the tool the AI may propose, the permission check, the preview, the log entry and the undo. A shortened example from [tools.ts](../src/tools.ts):

```ts
action('reply remove', 'admin', 'Remove an automatic reply or custom command', { when: 'text! Name or words' }, (c, a) => {
  c.need('reply', a.when, 'reply');
  c.drop('reply', a.when); // remembers the old value, so Undo works
  return `Removed the reply for "${a.when}"`;
});
```

To add a feature, add an action and a test, then run `node scripts/check-docs.mjs --write`.

## How a message is judged

The cheapest check goes first, and most messages never reach a model.

1. **Discord AutoMod** blocks messages before they appear. Manage it with `/automod add`.
2. **Local filters** on your server: words, links, spam, known scam images and more.
3. **The decision model** (Jev, or Gemini Decision) answers one yes-or-no question per rule, with how sure it is.
4. **A reasoning model** gives a second opinion, only when the answer is unclear or a rule wants to act.
5. **Code decides** what happens. A model never picks the punishment.

If AI fails, runs out of budget or gives a strange answer, steps 1 and 2 keep working and nobody is punished because of the error.

## How an AI rule earns its power

- **Watch:** it only keeps a record. Staff say whether it was right with `/rule review`.
- **Suggest:** it shows staff a card with buttons.
- **Act:** it deletes, warns or times out by itself. It never kicks or bans.

To act, its reviewed record must show with 95% confidence that it is right at least 98% of the time. With no mistakes at all, that takes 149 reviewed calls. An admin must then agree. Changing the rule's words or the model starts the record again. If staff reverse 3 of its last 50 actions, it goes back to suggesting.

## Privacy

- With no AI key, nothing leaves your server except to Discord and the feeds you follow.
- For your own rules, the provider receives the message, up to three earlier messages for context, and the channel name. Usernames and IDs are removed first. Turn the earlier messages off with the `ai.context` setting.
- When staff talk to Sage, the model sees what they wrote and what it looked up. Members' messages in cases are blanked out.
- Members' messages never go to free models that may train on them. On OpenRouter, Sage also asks for providers that don't collect data.
- Recent messages are kept for 7 days so rules can be tried on them. Change this with `messages.days`; 0 turns it off.
- Flagged images are never stored, only a fingerprint. After 30 days, the message behind a case is deleted and only a short summary stays.

## The code

| File | What it holds |
| --- | --- |
| [main.ts](../src/main.ts), [start.ts](../src/start.ts) | Settings, and putting the pieces together |
| [discord.ts](../src/discord.ts) | Discord's API and live connection, permissions |
| [db.ts](../src/db.ts), [jobs.ts](../src/jobs.ts) | The SQLite file, and work that happens later |
| [actions.ts](../src/actions.ts), [interact.ts](../src/interact.ts) | Actions, undo, slash commands and buttons |
| [moderation.ts](../src/moderation.ts), [filters.ts](../src/filters.ts), [guard.ts](../src/guard.ts), [images.ts](../src/images.ts) | Cases, filters, raids, rescue, snapshots, image fingerprints |
| [ai.ts](../src/ai.ts), [talk.ts](../src/talk.ts), [rules.ts](../src/rules.ts) | AI services and budget, talking, AI rules |
| [support.ts](../src/support.ts), [tools.ts](../src/tools.ts), [community.ts](../src/community.ts), [feeds.ts](../src/feeds.ts) | Everything else |

`npm run check` runs the type check, the tests, the size limit and the docs check. The tests talk to a small fake Discord on your own computer, so they need no token. `npm run memory` measures memory with 50 busy servers. The whole repository must stay under 250,000 tokens, and 150,000 is the goal.
