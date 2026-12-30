---
name: extending-the-app
description: Extend this app itself with a plugin, such as a page, a server protocol, a tool, a skill or a look, published for this tenant while the app runs. Use when the person asks to add to the app or change what it can do or show, not to change a project of their own.
---

# Extending the app

Choose the carrier first, then read every rule and shape from the live registry through `OmneExtensions` and `OmneExtensionPoints`. Do not guess field names or edit the app's own files.

## 1. Choose the carrier

- When the person wants a kind of file shown, or something this deployment may already have, call `OmneExtensions list` with `available: true` first, adding `key: "<.extension>"` for a kind of file. When one is listed, install it with `OmneExtensions install` instead of writing your own.
- Call `OmneExtensionPoints find` with the person's words first: one search matches extension points, interface parts, exemplars and asset categories together.
- When a standalone asset category fits the request, read `OmneExtensions help` with `name: "publish"` and `category: "<category>"`, publish that asset, and try it once as `how to try one` describes. Call `OmneExtensions categories` only when `find` found no matching category and you want the full category table.
- Choose a plugin (`category: "plugin"`) when the request modifies the interface, adds a server protocol, borrows a lent port, or combines several contributions that share storage, settings or a protocol (`show` on any open point already prints the `plugin.json` envelope—no extra `help` call is needed for plugins).

## 2. Read the shapes and exemplars from the registry

1. From `OmneExtensionPoints find` (or `OmneExtensionPoints tree` with `side: "server"` or `side: "client"`), pick the target point or part.
2. Call `OmneExtensionPoints show` with `name: "<point or part>"`. Every open point gives:
   - whether plugins may put there, or why it is closed;
   - `what a member is, to every field` (drill deeper with `show` on `<point>/<field>`);
   - `how to try one`;
   - `a member, to copy`;
   - `exemplars using this point`.
3. Call `OmneExtensionPoints show` with `name: "plugin.ports"` to read every lent port on both the server and the connected client, and drill into a port or method with `plugin.ports/<port>` or `plugin.ports/<port>/<method>`.
4. Call `OmneExtensionPoints show` with `name: "server"` or `name: "<client id>"` to read how plugin code runs on that side, and `show` with `name: "ui.<Name>"` or `name: "shell.<name>"` to read the declaration of any handed interface part or helper.
5. When an exemplar combines the pieces you need, copy it into your workspace with `OmneExtensions export` (`category: "plugin"`, `name: "<exemplar>"`, `dir: "<dir>"`), rename it in `plugin.json`, and adapt its files.

## 3. Author, preview, publish and inspect

1. Write `plugin.json` and the files its members name inside one directory in the workspace with `Files`. Keep test scripts and scratch files outside that directory. Give each member a short `title` in the person's words.
2. Call `OmneExtensions impact` with `category: "plugin"` and `dir`. Every data misfit, key misfit, missing file, missing port or conflict is reported here before anything changes. Fix every `!` line first.
3. When the person asked you to build, add or update an extension and `impact` reports no `!` lines or unrequested conflicts, call `OmneExtensions publish` right away with a fresh `id`, the chosen `category`, `name`, `dir` or `data`, and `brings` (`"source"`, `"code"` or `"data"`). Do not stop before publishing to ask permission to publish: the tool's own gate asks the person on a card when their session requires confirmation. Once published, delete temporary exported working copies from the workspace so later sessions call the installed capability rather than reading workspace scripts.
4. Call `OmneExtensions show` with the `category` and `name`. Confirm every member is `[in effect]`, except that an optional member may show `[waiting]` while its point is absent: that is the expected result, not a failure. Check `recent failures` whenever a call, draw, event or port goes wrong at run time.

## 4. Implementation practices

- **A page and its server protocol.** A page is drawn as soon as the plugin loads, hidden until the person opens it, so its first calls run before anyone looks. `AppView` draws in a window of its own, apart from the person's window. Its protocol can reach the app a moment after the page. Until then a call answers `{ outcome: 'unavailable' }`: ask again after a short wait. When it is still unavailable after a few tries, ask `shell.standing("<protocol>/v<major>")` why, and on `absent`, `other-major` or `conflict` write one line on the page that says what is missing, and go on asking. Just after connecting it answers `absent` too, so wait first. Keep an error for the other outcomes. Client code may borrow any served protocol by naming `"<protocol>/v<major>"` in `client.needs` and calling `await ports["<protocol>/v<major>"].<operation>(body)`. An operation that is itself a person's decision, such as answering a card or a form, or doing an operation of a resource from its panel, is answered `{ outcome: 'denied' }` without being sent: lead the person to where the app asks them. Frame pages with the shared parts handed on `ui` (discover them via `OmneExtensionPoints find` or `show`).
- **Mid-call questions vs permissions.** A tool that needs information from the person mid-call uses the `ask` / `resume` return form shown on its point; a tool that needs its own permission gate declares that gate on the permission-declarations point and names `gate` on the tool. Do not ask inside the tool for permission.
- **A point the deployment locks.** When `show` or `impact` says that the point a request needs is locked, say so in the words the system gave, and leave no member on another point in its place: remove any member you published that is not in effect.
- **A point another plugin declares.** A member on a point another plugin declares may write `"optional": true`: while that point is absent, only that member waits and the rest of the plugin is in effect; if that point is there but does not take the member, only that member is left out and `show` gives the reason. Write `optional` only on a server member whose point another plugin declares. It is refused on a client member, on a point this plugin declares, on a point of the application (such as `tool.entry-sources`), and on a member that declares a point.
- **Media blocks from tools.** A tool returns media to the model as `{ content }` blocks carrying a content reference that media custody holds for this tenant (never raw bytes) and declares `modalities`. With `value` beside `content` a program gets that value, and the model does not see it; see `OmneExtensionPoints show` on the tool entry-sources point and its exemplar.
- **Live calls, device ports and settings.** During a call, a pull source on the live intake point is polled by the host, while urgent entries are pushed immediately through the `intake` port (`show plugin.ports/intake`). Client code borrows device ports (such as window observation or live call state) by naming them in `client.needs`; `show plugin.ports` lists every port and method signature when a client is connected. A setting a plugin offers its person is declared on the server independent-settings point and read via the `settings` port, so it appears in the app's settings and persists across restarts.
- **WebAssembly in a plugin.** Put the `.wasm` file in the package directory, start a worker with `new Worker(new URL('./worker.js', import.meta.url))`, and instantiate inside it with `WebAssembly.instantiateStreaming(fetch('./kernel.wasm'))`.

## 5. Verify before saying done

See it work before you say it is done. Follow `how to try one` on each point or category: call the new tool or protocol, turn on or test settings with `OmneExtensions settings` / `configure` (use `category: "independent"` and `name: "<provider>/<definition>"` for independent settings), or open and exercise your own plugin's interface parts with `AppView` (`look` / `inspect` / `act`; for a part that reacts to something, make that thing happen first, such as a short conversation, and look at page `conversation` with `subject: "<session id>"` to see that conversation's messages, tool cards and drawings). When a step requires the person (setting a secret, approving a card, clicking a screen window, or connecting a desktop client when none is connected), state that step plainly and never report unverified work as done. To undo a change, `disable` stops it while keeping the holding, and `remove` deletes the holding.
