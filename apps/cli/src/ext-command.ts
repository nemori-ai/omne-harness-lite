import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { assetsProtocol } from '@omne-harness/assets-protocol'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import { capabilityOf, dataOf, runAsset } from './asset-command.ts'
import { readableFilesOf, stageFiles, type AssetCall, type Broken } from './asset-upload.ts'
import type { CliOutput, CommandEnvironment, CommandSpec, ExitCode } from './cli-types.ts'
import {
  loadLogin,
  localFailure,
  missingOption,
  refusedRequest,
  serverOption,
  unrecognized,
  usageError,
} from './command-support.ts'
import { EXT_GUIDE } from './ext-guide.ts'
import { outsideWords } from './ext-words.ts'
import { directoryIn, gitSourceOf, heldIn, heldUnder, takeCommit } from './git-package.ts'
import { treeOf } from './json-tree.ts'
import type { CallResult, Link } from './link.ts'
import { readOptions } from './options.ts'
import { exitCodeOf, report } from './report.ts'
import { splitArguments } from './split-arguments.ts'

type Rule = Readonly<{
  words: readonly [least: number, most: number]
  wants?: string
  accepted?: readonly string[]
  switches?: readonly string[]
  required?: readonly string[]
}>

const RULES = {
  tree: { words: [0, 0], accepted: ['--side', '--under', '--depth'] },
  find: { words: [1, 99], wants: '<words>', accepted: ['--side', '--limit'] },
  show: { words: [1, 1], wants: '<point, part, port or protocol> or <category>:<name>' },
  changes: { words: [0, 0], accepted: ['--since'] },
  categories: { words: [0, 0] },
  list: { words: [0, 1], accepted: ['--key', '--after', '--limit'], switches: ['--available'] },
  help: { words: [0, 1] },
  read: { words: [1, 2], wants: '<category>:<name>' },
  export: { words: [1, 1], wants: '<category>:<name>', accepted: ['--dir'], required: ['--dir'] },
  impact: {
    words: [1, 1],
    wants: '<category>:<name>',
    accepted: ['--dir', '--data', '--change'],
  },
  install: { words: [1, 1], wants: '<name>', switches: ['--replace'] },
  add: { words: [1, 1], wants: '<git address>#<commit>', accepted: ['--path', '--as'] },
  result: { words: [1, 1], wants: '<operation>' },
  'clear-data': { words: [1, 1], wants: 'plugin:<name>', switches: ['--yes'] },
} as const satisfies Record<string, Rule>

const AS_ASSET = {
  publish: 'create',
  enable: 'enable',
  disable: 'disable',
  remove: 'remove',
} as const

type Action = keyof typeof RULES
type Context = Readonly<{
  action: Action
  words: readonly string[]
  values: ReadonlyMap<string, string>
  link: Link
  tenant: TenantId
  output: CliOutput
  newId: () => string
}>
type Outcome = CallResult | Broken
type Extensions = 'help' | 'categories' | 'list' | 'show' | 'impact' | 'result'
type Points = 'tree' | 'find' | 'show' | 'changes'

const isAction = (value: string): value is Action => Object.hasOwn(RULES, value)

const assetCall =
  ({ link, newId }: Pick<Context, 'link' | 'newId'>): AssetCall =>
  (operation, body) =>
    link.call(assetsProtocol, operation, body, newId())

const askPoints = ({ link, tenant, newId }: Context, command: Points, params: object) =>
  link.call(pluginProtocol, 'ask-points', { tenant, command, params: treeOf(params) }, newId())

const askExtensions = (context: Context, command: Extensions, params: object, upload?: string) =>
  assetCall(context)('ask-extensions', {
    tenant: context.tenant,
    command,
    params: treeOf(params),
    ...(upload !== undefined && { upload }),
  })

const textOf = (result: Outcome): string | undefined =>
  result.kind === 'response' && typeof (result.body as { text?: unknown })?.text === 'string'
    ? (result.body as { text: string }).text
    : undefined

function answer({ action, output }: Context, result: Outcome): ExitCode {
  const name = `ext ${action}`
  if (result.kind === 'broken') return localFailure(output, `omne ${name}: ${result.reason}\n`)
  if (result.kind === 'rejected') return usageError(output, refusedRequest(name, result.rejection))
  const text = textOf(result)
  if (text === undefined) return report(name, result, {}, output)
  const code = exitCodeOf(result)
  ;(code === 0 ? output.stdout : output.stderr)(`${outsideWords(text)}\n`)
  return code
}

const given = (values: Context['values'], name: string): Record<string, string> => {
  const value = values.get(`--${name}`)
  return value === undefined ? {} : { [name]: value }
}
const counted = (values: Context['values'], name: string): Record<string, unknown> => {
  const value = values.get(`--${name}`)
  return value === undefined ? {} : { [name]: /^\d+$/u.test(value) ? Number(value) : value }
}

function show(context: Context): Promise<Outcome> {
  const [name = ''] = context.words
  const held = capabilityOf(name)
  if (held === undefined || held.category === 'exemplar')
    return askPoints(context, 'show', { name })
  return held.category === 'category'
    ? askExtensions(context, 'help', { name: 'publish', category: held.name })
    : askExtensions(context, 'show', held)
}

type Files = Readonly<{ version: string; entries: readonly Readonly<{ path: string }>[] }>
type Held = NonNullable<ReturnType<typeof capabilityOf>>

const filesIn = (context: Context, held: Held) =>
  assetCall(context)('read-package', { tenant: context.tenant, ...held })

async function fileIn(
  context: Context,
  held: Held,
  path: string,
): Promise<Uint8Array | CallResult> {
  const parts: Uint8Array[] = []
  for (let offset: number | null = 0; offset !== null;) {
    const read: CallResult = await assetCall(context)('read-package', {
      tenant: context.tenant,
      ...held,
      path,
      offset,
    })
    if (read.kind !== 'response' || read.outcome !== 'succeeded') return read
    const { part, next } = read.body as { part: Uint8Array | string; next: number | null }
    parts.push(typeof part === 'string' ? Buffer.from(part, 'base64') : part)
    offset = next
  }
  return new Uint8Array(Buffer.concat(parts))
}

async function runRead(context: Context, held: Held): Promise<ExitCode> {
  const { words, output } = context
  const path = words[1]
  if (path === undefined) {
    const listed = await filesIn(context, held)
    if (listed.kind !== 'response' || listed.outcome !== 'succeeded') return answer(context, listed)
    output.stdout(`${(listed.body as Files).entries.map(entry => entry.path).join('\n')}\n`)
    return 0
  }
  const file = await fileIn(context, held, path)
  if ('kind' in file) return answer(context, file as CallResult)
  output.stdout(outsideWords(new TextDecoder().decode(file as Uint8Array)))
  return 0
}

const isInside = (path: string): boolean =>
  !path.startsWith('/') && !path.split(/[/\\]/u).includes('..')

async function runExport(context: Context, held: Held): Promise<ExitCode> {
  const { values, output } = context
  const directory = values.get('--dir') as string
  const there = await readdir(directory).catch(() => [])
  if (there.length > 0)
    return localFailure(
      output,
      `omne ext export: ${directory} is not empty; give a directory that does not exist yet\n`,
    )
  const listed = await filesIn(context, held)
  if (listed.kind !== 'response' || listed.outcome !== 'succeeded') return answer(context, listed)
  const paths = (listed.body as Files).entries.map(entry => entry.path)
  if (!paths.every(isInside))
    return localFailure(output, 'omne ext export: a file of it lies outside the package\n')
  for (const path of paths) {
    const file = await fileIn(context, held, path)
    if ('kind' in file) return answer(context, file as CallResult)
    await mkdir(dirname(join(directory, path)), { recursive: true })
    await writeFile(join(directory, path), file as Uint8Array)
  }
  output.stdout(
    `wrote ${String(paths.length)} files to ${directory}:\n${paths.map(path => `  ${path}`).join('\n')}\nEdit them there, then: omne ext impact ${held.category}:<name> --dir ${directory}\n`,
  )
  return 0
}

/** A line of an impact that says the change would not take effect as it is. */
const FAULT = /^\s*! /mu

type Asked = Held & Readonly<{ change?: string }>

async function impactOf(
  context: Context,
  asked: Asked,
  directory: string,
  operation: string,
): Promise<ExitCode> {
  const { action, output, tenant } = context
  const files = await readableFilesOf(directory)
  if (typeof files === 'string')
    return localFailure(output, `omne ext ${action}: ${files}; nothing was sent\n`)
  const { category, name } = asked
  const upload = { call: assetCall(context), tenant, operation, capability: { category, name } }
  const staged = await stageFiles(upload, files)
  if (staged !== 'staged') {
    const { reason } = Object(staged.kind === 'response' ? staged.body : {}) as { reason?: string }
    if (reason !== 'not-a-directory-category') return answer(context, staged)
    const instead = `a ${category} is made from a body, not from a directory: give it with --data <JSON|@file>`
    return usageError(output, `omne ext ${action}: ${instead}\n`)
  }
  const told = await askExtensions(context, 'impact', { ...asked, dir: name }, operation)
  const code = answer(context, told)
  return code === 0 && FAULT.test(textOf(told) ?? '') ? 3 : code
}

/** What is sent holds a place on the server until it is published or given back. */
async function withUpload(
  context: Context,
  use: (operation: string) => Promise<Readonly<{ code: ExitCode; spent?: boolean }>>,
): Promise<ExitCode> {
  const upload = context.newId()
  let spent = false
  try {
    const used = await use(upload)
    spent = used.spent === true
    return used.code
  } finally {
    if (!spent) await assetCall(context)('discard-asset-upload', { tenant: context.tenant, upload })
  }
}

/** A category made from a body has no files to read: its rules judge the body, and nothing is written. */
async function checkData(context: Context, held: Held, given: string): Promise<ExitCode> {
  const { output, tenant } = context
  const body = await dataOf(given)
  if (typeof body === 'string') return usageError(output, `omne ext impact: ${body}\n`)
  const content = { kind: 'data' as const, body }
  const result = await assetCall(context)('check-asset', { tenant, ...held, content })
  if (
    result.kind !== 'response' ||
    (result.outcome !== 'succeeded' && result.outcome !== 'invalid')
  )
    return answer(context, result)
  const { reason } = result.body as { reason?: string }
  if (reason === 'a-directory-category')
    return usageError(
      output,
      `omne ext impact: a ${held.category} is made from a directory: write its files and give --dir <directory>. How: omne ext help ${held.category}\n`,
    )
  const says = reason === undefined ? '+ it would be taken' : `! it would be refused: ${reason}`
  output.stdout(`${held.category} ${held.name}, publish:\n  ${says}\n`)
  return reason === undefined ? 0 : 3
}

async function runImpact(context: Context, held: Held): Promise<ExitCode> {
  const { values } = context
  const data = values.get('--data')
  if (data !== undefined) return checkData(context, held, data)
  const directory = values.get('--dir')
  const change = values.get('--change')
  const asked = { ...held, ...(change !== undefined && { change }) }
  if (directory === undefined) return answer(context, await askExtensions(context, 'impact', asked))
  return withUpload(context, async operation => ({
    code: await impactOf(context, asked, directory, operation),
  }))
}

/** Publishes what one commit of a repository holds, when nothing in it is wrong for this omne. */
async function runAdd(context: Context): Promise<ExitCode> {
  const { words, values, output, tenant } = context
  const source = gitSourceOf(words[0] ?? '')
  if (typeof source === 'string') return usageError(output, `omne ext add: ${source}\n`)
  const named = values.has('--as') ? capabilityOf(values.get('--as')) : undefined
  if (values.has('--as') && named === undefined)
    return usageError(output, missingOption('ext add', '--as <category>:<name>'))
  const taken = await takeCommit(source)
  if (typeof taken === 'string') return localFailure(output, `omne ext add: ${taken}\n`)
  try {
    const path = values.get('--path') ?? '.'
    const directory = await directoryIn(taken.root, path)
    if (directory === undefined)
      return localFailure(output, `omne ext add: the repository has no directory ${path}\n`)
    const held = named ?? (await heldIn(directory))
    if (held === undefined) {
      const found = await heldUnder(directory, '')
      const has = found.length === 0 ? '' : ` It has some in: ${found.join(', ')}.`
      return localFailure(
        output,
        `omne ext add: ${path} has no plugin.json and no SKILL.md that names it.${has} Say which with --path <directory>, or what it is with --as <category>:<name>\n`,
      )
    }
    return await withUpload(context, async operation => {
      const code = await impactOf(context, held, directory, operation)
      if (code !== 0) return { code }
      const { address, commit } = source
      const takenFrom = `${address}#${commit}${path === '.' ? '' : ` ${path}`}`
      const body = { tenant, upload: operation, takenFrom }
      const done = await assetCall(context)('commit-asset-upload', body)
      const echo = { operation, capability: `${held.category}:${held.name}` }
      const told =
        done.kind === 'rejected' ? answer(context, done) : report('ext add', done, echo, output)
      return { code: told, spent: told === 0 || told === 5 }
    })
  } finally {
    await taken.dispose()
  }
}

async function runInstall(context: Context): Promise<ExitCode> {
  const { words, values, link, tenant, newId, output } = context
  const [name = ''] = words
  const stock = await link.call(pluginProtocol, 'list-stock', { tenant }, newId())
  if (stock.kind !== 'response' || stock.outcome !== 'succeeded') return answer(context, stock)
  const { plugins } = stock.body as { plugins: readonly { name: string; version: string }[] }
  const one = plugins.find(plugin => plugin.name === name)
  if (one === undefined) {
    const has = plugins.map(plugin => plugin.name).join(', ') || 'none'
    return localFailure(
      output,
      `omne ext install: this deployment carries no ${name}; it has ${has}\n`,
    )
  }
  const operation = newId()
  const body = {
    tenant,
    operation,
    name,
    version: one.version,
    ...(values.has('--replace') && { replace: true }),
  }
  const done = await link.call(pluginProtocol, 'install-stock', body, newId())
  return report('ext install', done, { operation }, output)
}

async function runClearData(context: Context, held: Held): Promise<ExitCode> {
  const { values, output, link, tenant, newId } = context
  if (!values.has('--yes'))
    return usageError(
      output,
      `omne ext clear-data: what ${held.name} keeps in this tenant cannot be brought back; add --yes to delete it\n`,
    )
  const body = { tenant, name: held.name }
  return report(
    'ext clear-data',
    await link.call(pluginProtocol, 'clear-data', body, newId()),
    {},
    output,
  )
}

const ABOUT_HELD = {
  read: runRead,
  export: runExport,
  impact: runImpact,
  'clear-data': runClearData,
} as const

const ANSWERED: Readonly<
  Record<
    Exclude<Action, keyof typeof ABOUT_HELD | 'install' | 'add'>,
    (context: Context) => Promise<Outcome>
  >
> = {
  tree: context =>
    askPoints(context, 'tree', {
      ...given(context.values, 'side'),
      ...given(context.values, 'under'),
      ...counted(context.values, 'depth'),
    }),
  find: context =>
    askPoints(context, 'find', {
      query: context.words.join(' '),
      ...given(context.values, 'side'),
      ...counted(context.values, 'limit'),
    }),
  show,
  changes: context => askPoints(context, 'changes', given(context.values, 'since')),
  categories: context => askExtensions(context, 'categories', {}),
  list: context =>
    askExtensions(context, 'list', {
      ...(context.words[0] !== undefined && { category: context.words[0] }),
      ...(context.values.has('--available') && { available: true }),
      ...given(context.values, 'key'),
      ...given(context.values, 'after'),
      ...counted(context.values, 'limit'),
    }),
  help: context => askExtensions(context, 'help', { name: 'publish', category: context.words[0] }),
  result: context => askExtensions(context, 'result', { id: context.words[0] }),
}

function runAction(context: Context): Promise<ExitCode> {
  const { action, words, output } = context
  if (action === 'install') return runInstall(context)
  if (action === 'add') return runAdd(context)
  if (action in ABOUT_HELD) {
    const held = capabilityOf(words[0])
    return held === undefined
      ? Promise.resolve(usageError(output, missingOption(`ext ${action}`, '<category>:<name>')))
      : ABOUT_HELD[action as keyof typeof ABOUT_HELD](context, held)
  }
  return ANSWERED[action as keyof typeof ANSWERED](context).then(result => answer(context, result))
}

async function runExt(
  args: readonly string[],
  output: CliOutput,
  environment: CommandEnvironment,
): Promise<ExitCode> {
  const [action = 'help', ...rest] = args
  if (rest.includes('--help')) {
    output.stdout(EXT_GUIDE)
    return 0
  }
  if (Object.hasOwn(AS_ASSET, action)) {
    const asset = AS_ASSET[action as keyof typeof AS_ASSET]
    const code = await runAsset([asset, ...rest], output, environment)
    if (action === 'publish' && code === 3)
      output.stderr(
        'omne ext publish: it was refused and nothing was published. Which part and why: omne ext impact. How one is written: omne ext help <category>\n',
      )
    return code
  }
  if (!isAction(action)) return usageError(output, `${unrecognized('ext')}${EXT_GUIDE}`)
  const rule: Rule = RULES[action]
  const valued = [serverOption, ...(rule.accepted ?? [])]
  const { words, options } = splitArguments(rest, valued)
  const read = readOptions(options, {
    accepted: valued,
    switches: rule.switches ?? [],
    required: rule.required ?? [],
  })
  const name = `ext ${action}`
  if (read.kind === 'missing') return usageError(output, missingOption(name, read.option))
  if (read.kind === 'unrecognized' || words.length > rule.words[1])
    return usageError(output, unrecognized(name))
  if (words.length < rule.words[0])
    return usageError(output, missingOption(name, rule.wants ?? '<name>'))
  if (action === 'help' && words.length === 0) {
    output.stdout(EXT_GUIDE)
    return 0
  }
  const loaded = loadLogin(read.values, output, environment)
  if (loaded.kind === 'exit') return loaded.code
  const { link, tenant } = loaded
  const { newId } = environment.services
  return runAction({ action, words, values: read.values, link, tenant, output, newId })
}

export const extCommand: CommandSpec = {
  name: 'ext',
  usage: '<command> [...]',
  summary:
    'Learn how this system is extended and extend it, from outside: what an agent inside knows of every place that takes something, said the same way. omne ext help says how to go about it.',
  run: runExt,
}
