import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { outsideWords } from '@omne-harness/cli'
import { membersOf, readManifest } from '@omne-harness/plugin-protocol'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { checkBody, checkDirectory, type Verdict } from './check.ts'
import { offlineOf, type Offline, type Snapshot } from './snapshot.ts'

const USAGE = `kit: write an extension of omne with no omne running.

  kit find <words>                 Points, interface parts, exemplars and categories by the words a person would use.
  kit tree [--side server|client] [--under <host>] [--depth <n>]
  kit show <name>                  What a point, a part, a port or a protocol takes, to every field, with a member to copy.
  kit categories                   The kinds of assets there are, and when to make which.
  kit help <category>[/<place>]    How one of a category is written.
  kit new <directory> [--from <exemplar>]
                                   Starts a plugin from an exemplar. kit find exemplar lists them.
  kit check <directory> [--as <category>:<name>]
  kit check --as <category>:<name> --data <file>
                                   Exit 0: taken. 1: refused, and why. 3: not to be told without an omne.
  kit stamp <directory>            Writes into plugin.json which version of each point it is written for. An omne that has another says so.
  kit about                        The commit of the omne this kit was made from.

Everything here is what omne was at that commit. The omne you publish to has the last word: omne ext impact, then omne ext publish.
The code of an extension is not run here.
`

type Said = Readonly<{ code: 0 | 1 | 2 | 3; out?: string; err?: string }>
const EXIT = { taken: 0, refused: 1, unsure: 3 } as const
const LEADS = {
  taken: 'taken',
  refused: 'refused',
  unsure: 'not to be told without an omne',
} as const

/** The words of an answer for a reader of this kit: what it can do itself, it says by its own name. */
const kitWords = (text: string): string =>
  outsideWords(text)
    .replaceAll(/omne ext export plugin:(\S+) --dir \S+/gu, 'kit new <directory> --from $1')
    .replaceAll(/omne ext (tree|find|show|categories|help)\b/gu, 'kit $1')

const usage = (why: string): Said => ({ code: 2, err: `kit: ${why}\n\n${USAGE}` })

const verdictSaid = ({ kind, text }: Verdict): Said => ({
  code: EXIT[kind],
  out: `${LEADS[kind]}\n${kitWords(text)}\n`,
})

async function told(
  subject: string,
  answer: ReturnType<Offline['points'] | Offline['extensions']>,
): Promise<Said> {
  const read = await answer
  return 'ok' in read
    ? { code: 0, out: `${kitWords(read.ok)}\n` }
    : { code: 1, err: `${kitWords(callFailureText(subject, read.failure))}\n` }
}

function capabilityOf(text: string | undefined) {
  const at = text?.indexOf(':') ?? -1
  return text === undefined || at < 1 || at === text.length - 1
    ? undefined
    : { category: text.slice(0, at), name: text.slice(at + 1) }
}

const OPTIONS = {
  side: { type: 'string' },
  under: { type: 'string' },
  depth: { type: 'string' },
  from: { type: 'string' },
  as: { type: 'string' },
  data: { type: 'string' },
} as const
type Given = Readonly<Partial<Record<keyof typeof OPTIONS, string>>>
type Command = (offline: Offline, words: readonly string[], given: Given) => Said | Promise<Said>

const DEFAULT_EXEMPLAR = 'notes-board'
const PLUGIN_NAME = /^[a-z][a-z0-9-]*$/u

async function started(offline: Offline, words: readonly string[], given: Given): Promise<Said> {
  const [directory] = words
  if (directory === undefined) return usage('new takes a directory')
  const from = given.from ?? DEFAULT_EXEMPLAR
  const files = offline.exemplar(from)
  if (files === undefined) return { code: 1, err: `kit: there is no exemplar ${from}\n` }
  const name = basename(directory)
  if (!PLUGIN_NAME.test(name))
    return usage(`${name} is not a plugin name: lower-case letters, digits and -`)
  const there = await readdir(directory).catch(() => [])
  if (there.length > 0) return { code: 1, err: `kit: ${directory} is not empty\n` }
  for (const [path, text] of Object.entries(files)) {
    const file = join(directory, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text.replaceAll(from, name))
  }
  await stamped(offline, [directory])
  return {
    code: 0,
    out: `${directory}: ${Object.keys(files).join(', ')}, from the exemplar ${from}.\nNext: kit check ${directory}\n`,
  }
}

async function checked(offline: Offline, words: readonly string[], given: Given): Promise<Said> {
  const named = capabilityOf(given.as)
  if (given.as !== undefined && named === undefined)
    return usage('--as takes <category>:<name>, such as skill:weekly-report')
  if (given.data !== undefined) {
    if (named === undefined) return usage('--data needs --as <category>:<name>')
    const text = await readFile(given.data, 'utf8').catch(() => undefined)
    if (text === undefined) return { code: 1, err: `kit: cannot read ${given.data}\n` }
    return verdictSaid(await checkBody(offline, named, text))
  }
  const [directory] = words
  if (directory === undefined) return usage('check takes a directory')
  return verdictSaid(await checkDirectory(offline, directory, named))
}

async function stamped(offline: Offline, words: readonly string[]): Promise<Said> {
  const [directory] = words
  if (directory === undefined) return usage('stamp takes a directory')
  const file = join(directory, 'plugin.json')
  const text = await readFile(file, 'utf8').catch(() => undefined)
  if (text === undefined) return { code: 1, err: `kit: cannot read ${file}\n` }
  const read = readManifest(text)
  if (read.kind === 'refused') return { code: 1, err: `kit: ${file}: ${read.reason}\n` }
  const used = new Set(membersOf(read.manifest).map(({ member }) => member.point))
  const writtenFor = Object.fromEntries(
    [...used].sort().flatMap(point => {
      const version = offline.versions.get(point)
      return version === undefined ? [] : [[point, version]]
    }),
  )
  const manifest = { ...(JSON.parse(text) as object), writtenFor }
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`)
  const said = Object.entries(writtenFor).map(([point, version]) => `  ${point} ${version}\n`)
  return { code: 0, out: `${file} is written for:\n${said.join('')}` }
}

const COMMANDS: Readonly<Record<string, Command>> = {
  find: (offline, words) =>
    words.length === 0
      ? usage('find takes the words of what you want to change')
      : told('kit find', offline.points('find', { query: words.join(' ') })),
  tree: (offline, _words, { side, under, depth }) =>
    told(
      'kit tree',
      offline.points('tree', {
        ...(side !== undefined && { side }),
        ...(under !== undefined && { under }),
        ...(depth !== undefined && { depth: Number(depth) }),
      }),
    ),
  show: (offline, [name]) =>
    name === undefined
      ? usage('show takes a name; kit tree lists every one')
      : told('kit show', offline.points('show', { name })),
  categories: offline => told('kit categories', offline.extensions('categories', {})),
  help: (offline, [category]) =>
    category === undefined
      ? { code: 0, out: USAGE }
      : told('kit help', offline.extensions('help', { name: 'publish', category })),
  new: started,
  check: checked,
  stamp: stamped,
  about: ({ commit }) => ({ code: 0, out: `omne ${commit}\n` }),
}

export async function runKit(snapshot: Snapshot, args: readonly string[]): Promise<Said> {
  const [name = 'help', ...rest] = args
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined
  if (name === '--help' || name === '-h') return { code: 0, out: USAGE }
  if (command === undefined) return usage(`there is no command ${name}`)
  try {
    const { positionals, values } = parseArgs({
      args: rest,
      options: OPTIONS,
      allowPositionals: true,
    })
    return await command(offlineOf(snapshot), positionals, values)
  } catch (error) {
    if (error instanceof TypeError && String(Reflect.get(error, 'code')).startsWith('ERR_PARSE'))
      return usage(error.message)
    throw error
  }
}
