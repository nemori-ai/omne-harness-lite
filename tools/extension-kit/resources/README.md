# omne extension kit

What you need to extend [omne](https://github.com/nemori-ai/omne-harness-lite) from outside: a plugin, a skill, a tool, an agent definition, a look, a connection to a service, and every other thing an agent inside omne can make.

The files in `kit/` and `guides/` are made from omne by one command. `kit/kit.mjs about` prints the commit. Do not edit them here.

## With a coding agent

Claude Code:

```sh
claude plugin marketplace add nemori-ai/omne-extension-kit
claude plugin install omne-extension@omne
```

Codex:

```sh
codex plugin marketplace add nemori-ai/omne-extension-kit
codex plugin add omne-extension@omne
```

Then ask for what you want. The agent asks your omne what can be extended.

Give the agent a login of its own. It can read, check, publish and switch on extensions, and nothing else:

```sh
omne delegate-login --name "Claude Code" --into ~/.omne-agent
omne ext find a page in the sidebar --home ~/.omne-agent
```

To end that login, run `omne revoke-login --target-login <the loginId that delegate-login printed>`. The code of an extension runs in your omne after it is published. Give this login only to an agent whose code you accept.

## By hand

With an omne that runs, use `omne ext`. `omne ext help` lists the commands.

Without one, use the kit. It needs Node.js 24 and nothing else:

```sh
node kit/kit.mjs find a page in the sidebar
node kit/kit.mjs show <a name it found>
node kit/kit.mjs new my-plugin
node kit/kit.mjs check my-plugin
```

| `check` ends with | Meaning |
| --- | --- |
| 0 | The rules of omne at that commit take it. Its code was not run. |
| 1 | They refuse it. The answer says where and why. |
| 3 | This cannot be told without an omne. |

`check` in the CI of your repository needs no omne:

```yaml
- uses: actions/checkout@v6
  with: { repository: nemori-ai/omne-extension-kit, ref: <a commit>, path: .kit }
- run: node .kit/kit/kit.mjs check plugin
```

`kit/omne.d.ts` has the types. In a module of the interface:

```js
/** @type {import('../kit/omne').ClientModule<'shell.pages'>} */
export const page = ({ React }) => ({ /* your editor now knows the fields */ })
```

`guides/` has the guides that the agents inside omne follow, in the words of the command line.

## Share it

Put the extension in a git repository. Others add it with the address and a full commit:

```sh
omne ext add https://github.com/you/your-plugin.git#<commit> --path plugin
```

## License

MIT. `kit/THIRD-PARTY.txt` has the licenses of the packages inside `kit/kit.mjs`.
