---
name: extend-omne
description: Extend omne from outside it, with the omne command line. Use when asked to add to omne or change what it can do or show, such as a page, a tool, a skill, a look, a connection to a service, an agent definition or any other plugin or asset, or to fix or update one of these.
---

# Extending omne

An omne tells what can be extended in it, at the moment it is asked. This text names no place and no field, because they come and go. Ask. Do not guess a name, and do not look for the source code of omne: nothing you need is only there.

## Before you start

1. Run `omne ext help`. It lists every command.
2. If it answers that you are not logged in, stop and ask the person for a login of your own. They run `omne delegate-login --name <your name> --into <a directory>`. You then add `--home <that directory>` to each command. Such a login can extend omne and nothing else. Do not ask for their password, and do not use their login.
3. If no omne can be reached, work with the kit: see [Without an omne](#without-an-omne).

## The way through

1. **Read how to go about it.** `omne ext read skill:extending-the-app SKILL.md` is the guide the agents inside omne follow, in your commands. `omne ext list skill` names the other guides. Read the one that fits before you write a file.
2. **Find.** `omne ext find <a few of the person's own words>`. Take a ready one before you write one: `omne ext list --available`.
3. **Read what it takes.** `omne ext show <name>` gives every field, how to try one, and a member to copy. `omne ext help <category>` does the same for a kind of asset.
4. **Start from something that works.** `omne ext export <exemplar> --dir <directory>` gives the files of an exemplar.
5. **Check.** `omne ext impact <category>:<name> --dir <directory>`, or `--data <JSON|@file>` for a kind made from a body. A line that starts with `!` says what is wrong and where. Correct each one, then ask again.
6. **Publish.** `omne ext publish <category>:<name> --dir <directory>`. It is in effect at once, and its code then runs in that omne.
7. **Look.** `omne ext show <category>:<name>` says of each part whether it is in effect, and what went wrong lately. The interface can need some seconds, and an open window, before it tells. Ask again.
8. **Try it** as `show` said. Done means that you saw it work, or that you say which part you did not see.

## What you cannot do from here

- **See the interface.** Ask the person to open it and to tell you what they see. An agent inside omne can open it, click and look for itself.
- **Talk to the agent inside omne.** To see it use what you made, ask the person to try it there, and give them the words to say.
- **Do what is a person's.** A secret, a consent, a card, and most settings. Give the step in full: the `omne` command with every value in it, or where it is in the app. Say what the person will see when it is done. An answer of `denied` can mean this. Do not go around it.

If the person can choose, say plainly that an agent inside omne can do the same work and also see and try the result itself.

## Without an omne

The kit answers the same questions from what one omne was at one commit: https://github.com/nemori-ai/omne-extension-kit. Run `node kit/kit.mjs help` in a copy of it. `kit check <directory>` ends with 0 when the extension is taken, 1 when it is refused, and 3 when that cannot be told without an omne. The omne it is for has the last word.

## Keep it

An extension lives in a repository of its own, not in omne. Commit the directory you publish. Others take it with `omne ext add <git address>#<commit>`.
