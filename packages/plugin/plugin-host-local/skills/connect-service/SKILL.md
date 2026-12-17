---
name: connect-service
description: Get the tools of an outside service, such as mail, calendar, documents, sheets or chat, when the person asks for something done there. Use before you tell the person you cannot do it.
---

# Connecting a service

What this app can do in an outside service comes from tools you find with `Tools search`, not from what you remember. Take the first step that finds a tool, and then do the task.

1. **Search.** `Tools search` with the task and the service, for example `send email gmail`. When a tool comes back, call it. When the endpoint of the service is in `withheld` with a reason that says it is not connected, go to step 5.
2. **A plugin that brings it is off.** `OmneExtensions list` with category `plugin`, and with category `mcp`. Enable the one that brings the service with `OmneExtensions enable`.
3. **This skill brings it.** The directory `plugins/google-workspace/` next to this file is a whole plugin. It brings nine MCP endpoints of Google's own servers: Gmail, Google Drive, Docs, Sheets, Slides, Calendar, Tasks, Contacts and Chat. None of them can act before the person connects it. The person did not ask for a change to the app, so ask once, in one message: name the plugin and its nine services, and say what the person does after it: set a Google OAuth client once, and connect each service that they use. When they agree, publish it with `OmneExtensions publish`: category `plugin`, name `google-workspace`, `dir` the absolute path of that directory, and `brings` set to `source`. Do not ask again because impact lists all nine. Then go to step 5.
4. **Nothing brings it.** Look for a hosted MCP server of the service and register it as an endpoint: the skill `connect-source` gives the two calls. When there is none, write a plugin: the skill `extending-the-app` gives the method (return `{ status, body }` from `ports.outbound.request` directly to the model without rejecting 2xx JSON whose keys you have not yet seen live, and use a custom `gate` on the permission-declarations point—never an `ask` text card—when the person wants per-call approval).
5. **The person connects it.** Tell the person, in one message, what is still to do. For the plugin `google-workspace`, when its client is not set yet: on the 资产 page, tab 插件, plugin `google-workspace`, section 设置与权限, set the Google OAuth client, a client of the type Desktop app, made in their Google Cloud project with "Use this client for an AI-powered agent" checked. Then, for each endpoint: on the 资产 page, tab MCP, at the endpoint (for example `gmail`), click 连接 and agree in the browser. Google also needs the MCP API of each service turned on in that Cloud project (for example "Gmail MCP API"). When a tool result says such an API is disabled, or a connected Google endpoint cannot list its actions, tell the person which API to turn on. End your turn. When they say it is done, go back to step 1.

When a connected endpoint loses its sign-in, the call itself asks the person on a card in 待你决定 to connect again, and it goes on once they choose 「已连好」. You see that call only as `pending`. Read it at most once more, then tell the person that a call waits for them in 待你决定, and end your turn. When they say it is done, read it once with the recovery call that `pending` gave. A refused read there is not a refusal of the action: the result belongs to the earlier turn and cannot be read from this one. Then call the tool again: at once for an action that only reads; for one that changes something (a draft, a sent mail, a label), first check whether it already took effect, and do it again only when it did not.

Guardrail: The person signs in and agrees in the browser. You never sign in, never ask for a password, a key or a client secret in the chat, and never open a sign-in page yourself.

When you are done, tell the person what you connected and what is left for them to do.
