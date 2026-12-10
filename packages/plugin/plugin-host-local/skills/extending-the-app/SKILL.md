---
name: extending-the-app
description: Extend this app itself with a plugin, such as a page, a server protocol, a tool, a skill or a look, published for this tenant while the app runs. Use when the person asks to add to the app or change what it can do or show, not to change a project of their own.
---

# Extending the app

A plugin is one directory with `plugin.json` at its root. Each member puts one item on one point of the app, on the server or on the client. Each point says what it accepts and whether a plugin may put there. This skill gives the method and whole examples. The rules come from the two tools.

## The method

1. Find the place. Call `OmneExtensionPoints find` with the person's words, or walk `tree` level by level. `show <point>` tells you these things about a point: whether plugins may put there, and why not; what a member gives; a member to copy; what your code is called with. For `plugin.ports` it also tells how to ask for a port.
2. Write the directory in the workspace with Files: `plugin.json` and the files its members name. Copy the member `show` gave. Change the values, not the field names. Everything in the directory is published, so keep test scripts and other working files outside it. Give each member a `title` in the person's words: the plugin's page in the app and the panels before disabling or removing it call the member by it.
3. Before publishing, call `OmneExtensions impact` with category `plugin` and `dir`. It says what would take effect and what would not, and why.
4. Publish with `OmneExtensions publish`. Give category `plugin`, the name in `plugin.json`, and `dir`.
5. Check with `OmneExtensions show`, category `plugin` and the name. It lists each member and whether it is in effect, with the reason when it is not.
6. See it work before you say it is done. A member in effect can still do the wrong thing. Look with `AppView` at what the person will see. For a part that reacts to something, make that thing happen first, for example a short conversation, and then look. Fix and publish again until it does what the person asked.
7. To undo, `disable` keeps the plugin and stops it. `remove` drops it.

`OmneExtensions help` with name `publish` and category `plugin` gives the fields of `plugin.json`.

## A page and its server side

A page is drawn as soon as the plugin loads, hidden until the person opens it, so its first calls run before anyone looks. Its protocol can reach the app a moment after the page. Until then a call answers `{ outcome: 'unavailable' }`. Read that as not yet: ask again after a short wait, as `notes-page` does, and keep an error for the other outcomes. Build the page from the shared parts your code receives as `ui`, as the app's own pages are: `ui.PageColumn` with `ui.PageHeader` on top, and `ui.LoadingState` while you wait. The app does not frame a page for you.

## Examples

Each directory is a whole plugin. A test of the release publishes it as it is here. Read the files with Skills `read_file`.

| Directory | What it adds |
| --- | --- |
| `examples/weather-protocol/` | A server protocol `weather/v1` with one read operation, on `access.protocols`. |
| `examples/send-button-look/` | A look on the client: the accent token of the app, and the style of the send button. |
| `examples/sidebar-right/` | The sidebar on the right of the window, on `shell.layout` with the key `shell.sidebar`. Disable or remove the plugin and the sidebar is on the left again. The app's own files do not change. |
| `examples/notes-page/` | A page in the sidebar that shows notes its own server side keeps: a client page that needs `notes/v1`, and the server protocol `notes/v1`. The page asks again until the server side answers. |
| `examples/page-reader/` | A tool the agent calls in a session: `reader__read` on `tool.entry-sources`, which reads a page through the port `web`. Whether a call asks the person first follows the permission handling of the session, as for any tool of a plugin: a session that asks when needed asks at the first call, a session that skips asking runs it at once. |

To start from one, copy its directory into the workspace, give it a new name in `plugin.json`, and change what it does.

A tool that needs the person to decide or tell something in the middle of a call asks them itself, on a card: `show tool.entry-sources` gives the form, `resume`. Do not make the agent relay the question. A plugin that brings several MCP servers puts each on `mcp.endpoints`; each has its own permission and key on the plugin's page. A tool that needs a permission of its own (it sends, while the others only read) names a gate, `gate: "send"`, and the manifest declares that gate on `governance.permission-declarations` (`show governance.permission-declarations` gives the member); each declared gate is a permission of its own on the plugin's page, and asks the person before each such call with what it would do; do not also ask inside the tool for that permission — `resume` is for what you must know to do the work. A tool that names a gate the manifest does not declare does not load.

A tool can show the model a picture, a voice clip or a file, not only words: it returns `{ content }` and writes `modalities`; `show tool.entry-sources` gives the form. The reference in a block is one media keeps for this tenant, never the bytes.

A plugin can tell a call what the person should know while they talk with the app: `show live.intake-sources` gives the member. The words of an entry go to the call at once. The whole entry, its originals included, reaches the session that works behind the call with the next thing the person hands over, so a source that gives many entries does not wake that session each time; an entry that cannot wait says `wake`. The host asks a source by `pull`. When your own code learns something in the middle of a call (your page called your protocol, your tool was called), hand the entry in at once through the port `intake` instead of waiting for the next pull: `show plugin.ports` gives its method. An answer `too-fast` took nothing: put the news into your next entry.
