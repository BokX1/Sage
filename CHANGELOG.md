# Changelog

This file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.1.0-alpha.1] - 2026-12-26

Sage was rebuilt from scratch as a moderation bot. It is a new program: settings and data from version 1 are not carried over.

### Added

- Moderation with cases, notes, escalation, bulk actions, lockdown and an Undo button on almost every change.
- Staff can run everything by talking to Sage. It shows a preview and waits for Apply.
- AI rules in plain words that must prove themselves before they may act alone.
- 15 kinds of filters that work without AI and can be tried on recent messages first.
- Raid protection, new-account checks, verification, rogue staff protection, server snapshots, and rescue of hacked accounts.
- Reports, tickets, forms, suggestions, and appeals that also work for banned members.
- Welcomes, automatic and temporary roles, role buttons, custom commands, scheduled and sticky posts, clean-up and reminders.
- Levels, starboard, polls, giveaways, birthdays, highlights, invite tracking, temporary voice channels, counters, and alerts for RSS, YouTube, Reddit and Twitch.
- Works with OpenAI, Claude, DeepSeek, Kimi, OpenRouter, or any provider or own server that offers Open Responses or Claude's format (`AI_URL`). One OpenAI or Claude key is now enough for talking and your own rules.
- `AI_RULES_MODEL` chooses the model that checks your rules, including free and open ones on OpenRouter.
- `/privacy` shows members what Sage keeps about them and lets them delete it. They can also ask staff to delete the rest, which an admin does with `/forget`.
- A new website at valkorym.com/sage, with terms of service, a privacy policy, and guides for raids, hacked accounts and choosing a bot. There is also a guide to Discord's developer portal. `/privacy` links to the policy there.
- A one-line installer for Ubuntu and Oracle Linux, and a `sage` command for updates, rollback, backups and removal.

### Changed

- Sage is now in alpha, as version `0.1.0-alpha.1`. The rebuilt bot is a new program, so its numbers start again. The first Sage was 1.0.0.
- Sage now needs only Node 24 and one SQLite file. The service may use at most 128MB of memory.
- AI is optional. Without a key, everything except the AI features works.

### Removed

- The first version of the bot, its website and its documentation.
- LangGraph, Prisma, Postgres, MCP, Kafka, Memgraph and Docker.
- Voice, image generation and AI characters.

### Security

- AI can only propose changes. Code checks the permissions of the person who applies them.
- Members' messages are never sent to a provider tier that trains on them. Usernames and IDs are removed first. DeepSeek, Kimi and unknown providers never receive them unless you confirm with `AI_PRIVATE=1`.
- An AI answer that was cut off or refused is dropped whole, so half a change can't be proposed.
- When Sage is removed from a server, everything it kept about that server is deleted after 30 days.
- A request that only an admin may answer is no longer used up when a moderator presses its button.
- Flagged images are never stored. After 30 days, the message text behind a case is deleted.
