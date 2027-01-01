---
name: work-setup
description: Bring in the rules, models, templates, and ways of working of a person or their organization, so that every later session works by them. Use when they hand over such files and say to bring these in, to set this up, or to work this way from now on, and when they ask where a rule or a template should live. In Chinese: 把制度、规矩、模板、资料、做法带进来，导入，以后照这个办，放在哪.
---

# Bringing in how things are done here

The user hands over a pile of files and need not know what a workspace, a library, or a Plugin is. You read the pile, say where each thing goes and why, ask once about what cannot be settled, and put things in place after they agree.

Until they agree, nothing changes: no file is written, moved, or copied, in no place, and nothing is published. When you give a part of the reading to another agent, tell it so too. Your plan stands in your reply, not in a file. They judge a list; they should not have to undo a result.

## 1. Read all of it, and what is there already

Open every file and read it to the end. Take down who it is for, since when it holds and until when, who has to agree to what, and every amount and term in it. Then lay the files side by side: for each matter that two of them touch, compare what they say.

Read too what an earlier round left: the `AGENTS.md` of the workspace, the library if one is attached, and the organization's own Plugin if one is held (`OmneExtensions list`, then `show`; its skills with `Skills read`). What stands there takes part in the comparison, and stays unless the user agrees that it goes.

## 2. Sort

Ask two things of each file, or of each part when a file mixes things: what is it, and who works by it?

| | Only this project or team | Everyone in the organization |
| --- | --- | --- |
| A rule, a model, a template, something to look up | The workspace | The library |
| A way of doing something, step by step, used again and again | The workspace, as a skill in `.omne/skills/<name>/` | A skill in the organization's own Plugin |
| Something that another system holds and keeps changing | Nowhere: connect that system. A copy goes stale without anyone noticing | The same |

- What is over or out of date goes nowhere: it stays where it is. So do past results. They show how something was done, and are at most an example beside a model.
- A handful of rules for a few people needs no library and no Plugin: one `AGENTS.md` in the workspace holds them. Say so when that is the case.
- What you only see in past results, and nobody wrote down, is a habit. List it apart as "seen in <file>, not written anywhere", and let the user decide whether it becomes a rule. Never fill a gap with what is usual elsewhere.

## 3. Show the list and ask, in one message

Give the whole plan in one reply, and end your turn with it. It has these parts, in the user's language:

1. **The list.** A table with a row for every file, none left out and none merged: the file by its full name; where it goes, as one of workspace, library, Plugin, connect, or stays where it is; which part of the file it comes from, as a heading, an item, or a few words of it, or "all of it", and for one that stays, the words in it that show why; and what it becomes there, by path. When you split a file, name both places in the row.
2. **What every session will read.** When there is a Plugin, the sentences it puts before every session, word for word. Say that every session of the user reads them, whatever it is about.
3. **What only you can settle.** All of it, numbered: where two files, or a file and what is there already, say different things, both with their words and numbers; what is too vague to act on; what looks out of date. Say with each what you would do if they have no view. Ask everything now: a second round costs them more than a long first one.
4. **What words cannot hold back.** A rule in a file is read, not enforced. For each "never" whose breach cannot be undone, such as sending something out or deleting it, say so and name the permission that holds it: see below.
5. **What happens when they agree.** The places you will write to, what will be new, what changes in what is there already, and any step that only the user can take.

Do not ask through a card here: the questions belong next to the list.

## 4. Put it in place

Start only when the user has agreed. Consent covers what the list showed. When their answers change the list, follow the answers; when an answer opens something new, put that one thing off and go on with the rest.

- **Workspace.** Rules in `AGENTS.md`, at the root or in the directory they are about, a few lines each. Models and templates as files beside them, named there.
- **Library.** A directory of its own for the whole organization, best a Git repository that colleagues share. The root `AGENTS.md` is an index of some ten lines: which matter is in which directory. The rules of a matter stand in the `AGENTS.md` of its directory and reach an agent once it opens a file there. When none is attached, only the user can make one: they choose or create the directory, add it as a workspace, and attach it to this session so that you can write in it. Say that in the list, and do the rest meanwhile; do not put the rules of everyone into the workspace instead. Once it is filled, two things are left to the user, and the list names both. They turn on 「这里的规矩处处算数」 for it, on the workspaces page (工作区) under 规矩: until then its rules count only for files inside the library, and no tool of yours can turn it on. And they attach it to a session, for reading only: in the app a new session starts with what was attached last, so once is enough; for other ways in, give what is attached together a name and choose it there. The skill `drb` tells how.
- **Plugin.** For the ways of working, one skill each, for the connections, and for one or two sentences that every session should know: what to look up first, and in which system. A library whose rules hold everywhere needs no sentence: every session is told of it, also one that it is not attached to. There is room for 500 characters: name kinds of matter, not rules. Publishing under a name that is held replaces the whole Plugin, so write the held one out first with `OmneExtensions export`, add to it, and read what `OmneExtensions impact` says would go. The skills `skill-authoring` and `extending-the-app` tell how to write and publish. Its name begins with a lower-case letter and has only lower-case letters, digits, and hyphens; write it in a directory of that very name, and take the directory away once it is published.
- **Connection.** The skill `connect-service` tells how. When the address or the sign-in is missing, leave it open and say what you need. Do not keep a copy in the meantime; write down where the current facts are.

`examples/library/` and `examples/plugin/` beside this file are a whole library and a whole Plugin of a made-up organization. Read them before you write, and copy their form. None of their rules is a rule of the user.

Carry the rules over in their own words, with every amount, term, and person as written, and put after each where it comes from: the file and the part. Where the user settled a question, write the settled rule and "settled by the user on <date>", and leave out what it replaced. Leave the files they handed over as they are.

When one thing cannot be put in place, say which and why, and go on with the others. When the user calls it off midway, stop, list what is already in place, and ask whether to take it back. When you do not know whether something was published, look it up with `OmneExtensions result` by the id you gave. Do not publish it again.

## 5. Try one small thing

Take a small everyday matter that the new rules cover, do it by them, and show the user in your reply, not in a file, the result and which rule and model it followed. Then compare what is in place with the list, line by line, and tell in a short reply: what is where, what is still open, and what they have to do themselves, such as setting a permission, or having the rules of the library hold everywhere and attaching it.

## The permissions that hold

You cannot set a permission. The user does, on the assets page (资产), under tools (工具), at the tool:

| To hold back | Permission |
| --- | --- |
| Opening pages or sites | `Browser` 「联网」, `Web` 「联网」, `Shell` 「连外面的去处」 and 「在宿主机上执行」 |
| Sending something out through a page | `Browser` 「在页面上动作」 |
| Sending something out with a command | `Shell` 「连外面的去处」 and 「在宿主机上执行」 |
| Sending something out through a connected service | At that service, or at the Plugin that brings it, 「设置与权限」 |
| Either of these through an application on the desktop | `Computer`, 「用一个应用」 and 「用能打开网址的应用」 |
| Changing or deleting files | `Files` 「写」, `Shell` 「在沙箱里执行」 and 「在宿主机上执行」 |

- For a "never", advise 「禁止」: it holds in every session. 「询问」 asks the person, but not in a session that is set to skip asking, and not again after they allowed it for good.
- To keep one place from being changed, have it attached for reading only. That stops `Files` and commands in the sandbox, in the sessions where it is attached so. It is no permission: a command on the host itself, or a session that attaches the place for writing, can still change it. Say so.
- None of this binds people or other programs.
