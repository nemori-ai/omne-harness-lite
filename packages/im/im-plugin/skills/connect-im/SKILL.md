---
name: connect-im
description: Put the assistant on the chat a company wrote itself, so that it asks and answers colleagues there. Use when the person wants the assistant on their own company's IM and the IM page does not offer it. In Chinese: 把助理接到公司自己写的 IM、内部聊天上，自研 IM 接入.
---

# Connecting a chat the company wrote itself

Slack comes with the app: for it, and for whatever else the IM page already offers, the person presses 接上 there and nothing has to be written. This is for a chat of the company's own. You write a small plugin that puts one platform on `im.providers`; the app does the rest, such as who is answered, what the person reads first, and that nothing is said twice.

## 1. See what the chat can do

Read the description of its interface before you write. You need four things of it. Where one is missing, tell the person which and stop: nothing can stand in for it.

- **Who am I**: the account the assistant speaks as.
- **What is new since**: everything said after a number or a time you give. A list of the latest messages does for it when each has an id and a time.
- **Say something** in a group, in a thread, and to one person.
- **Find** people and groups by name and by id.

Two more make it better: reading a talk back, and a field of your own on a message that comes back when it is read, so that a message whose fate is not known can be found again.

Ask for the address and the description when the person did not give them. Never ask for the token in the chat.

## 2. Copy the example and change it

The directory `example/` next to this file is a whole plugin for a made-up chat: `plugin.json` and `house.js`. Copy both to a directory of their own in the workspace. Then change:

- in `plugin.json`: the name, the key and the title of the member, the host under `outbound.hosts` (with its port where it has one), and how the chat takes its token. A host is written without `https://`; only this machine is reached without it.
- in `house.js`: the host, the paths, and the functions that turn what the chat says into what the app takes. Leave the shape of what goes back as it is.

`OmneExtensionPoints show` with `im.providers/pull` says what `pull` gets and has to give; so for `send`, `find`, `people`, `history` and `check`. Read each before you write it.

What has to hold, whatever the chat is like:

- **A message keeps one id**: the one its chat names it by, in a thread or when it is read back. What happened often has a number of its own too, and that is not it. By this id, what is told twice is known and not answered twice, and the answer goes into the thread of the message: with the wrong one it lands outside. No two messages of the whole chat share one: where each group counts for itself, put the id of the group in front.
- **The cursor is where the app goes on after it was off.** With `cursor` null, give nothing and the cursor of now: what was said before is not for the assistant. When you cannot tell what is new, throw. Never give an empty list for it: what was said then is lost. The cursor is a string every time; where nothing was said, it is the one you were given.
- **Times are told with their zone.** A local time with a `Z` behind it is hours off, and what was said hours ago is not answered by itself.
- **`send` sends once.** It never tries again. When the connection breaks or the time runs out, the message may be there: answer `unknown`, not `refused`. `ports.outbound` answers `refused` with a reason that begins with `network` for a broken connection, and that is `unknown` too. Only what the chat itself turned down, or what never left, is `refused`.
- **Who is not surely of the company** is `outsider` or `unknown`. The person then reads everything before it goes.
- **Say no truly in `about`.** What it says the chat can do is relied on.
- There is no `connect`, no `card` and no button. The person cannot be known on this chat, so nothing they press or write there counts as theirs. Tell them: they let things go in the app, and to take a talk over they press 接手 on the IM page.

## 3. Publish it

`OmneExtensions publish`: category `plugin`, its name, `dir` the absolute path of the directory, `brings` set to `source`. The person is asked. When it does not load, `OmneExtensions show` says why: correct that and publish again.

## 4. What only the person does

Tell them in one message, and end your turn:

1. On the 资产 page, tab 插件, at the plugin, section 设置与权限: fill in the token.
2. On the IM page: press 接上 at the new platform, and fill in what colleagues call them.
3. It then says 可用. What is missing stands there otherwise.
4. To have colleagues answered, they write a note on that page for a group or a person. Without one the assistant only tells them that somebody looked for them.

New words are fetched every ten seconds, so an answer takes a little longer there than on Slack.

When they say it does not work, read `OmneExtensions show` of the plugin: the last failures of its code stand there. Correct the code, publish it again, and have them look once more.
