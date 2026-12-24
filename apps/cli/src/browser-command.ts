import { browserProtocol, type BrowserProtocol } from '@omne-harness/browser-protocol'
import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import type { BodyOf } from '@omne-harness/sdk/core'
import type { CliOutput, CommandEnvironment, CommandSpec, ExitCode } from './cli-types.ts'
import {
  loadLogin,
  missingOption,
  serverOption,
  tenantOption,
  unrecognized,
  usageError,
  type Option,
  refusedRequest,
} from './command-support.ts'
import { readOptions } from './options.ts'
import { report } from './report.ts'

type Operations = BrowserProtocol['operations']
/** What a person does through the pictures of a page has no line of text; the rest does. */
type Name =
  | 'list-tabs'
  | 'take-tab'
  | 'lock-tab'
  | 'unlock-tab'
  | 'return-tab'
  | 'close-tab'
  | 'list-remembered'
  | 'list-sites'
  | 'delete-remembered'

type Asked = Readonly<{
  operation: Name
  options: readonly ('--session' | '--tab' | '--site' | '--name')[]
  /** An option nobody has to give, and the words it takes. */
  choice?: Readonly<{ option: '--did'; words: readonly string[] }>
  body: (values: Option, tenant: TenantId) => BodyOf<Operations[Name]>
}>

const ofTab = (operation: 'take-tab' | 'lock-tab' | 'unlock-tab' | 'close-tab'): Asked => ({
  operation,
  options: ['--tab'],
  body: (values, tenant) => ({ tenant, tab: values.get('--tab') ?? '' }),
})

const ASKED: Readonly<Record<string, Asked>> = {
  'list-browser-tabs': {
    operation: 'list-tabs',
    options: ['--session'],
    body: (values, tenant) => ({ tenant, session: values.get('--session') ?? '' }),
  },
  'take-browser-tab': ofTab('take-tab'),
  'lock-browser-tab': ofTab('lock-tab'),
  'unlock-browser-tab': ofTab('unlock-tab'),
  'close-browser-tab': ofTab('close-tab'),
  'return-browser-tab': {
    operation: 'return-tab',
    options: ['--tab'],
    choice: { option: '--did', words: ['done', 'cannot'] },
    body: (values, tenant) => ({
      tenant,
      tab: values.get('--tab') ?? '',
      did: values.get('--did') === 'cannot' ? 'cannot' : 'done',
    }),
  },
  'list-browser-accounts': {
    operation: 'list-remembered',
    options: [],
    body: (_, tenant) => ({ tenant }),
  },
  'list-browser-sites': {
    operation: 'list-sites',
    options: [],
    body: (_, tenant) => ({ tenant }),
  },
  'delete-browser-account': {
    operation: 'delete-remembered',
    options: ['--site', '--name'],
    body: (values, tenant) => ({
      tenant,
      site: values.get('--site') ?? '',
      name: values.get('--name') ?? '',
    }),
  },
}

async function runBrowser(
  name: string,
  asked: Asked,
  args: readonly string[],
  output: CliOutput,
  environment: CommandEnvironment,
): Promise<ExitCode> {
  const read = readOptions(args, {
    accepted: [
      ...asked.options,
      ...(asked.choice === undefined ? [] : [asked.choice.option]),
      '--tenant',
      serverOption,
    ],
    required: asked.options,
  })
  if (read.kind === 'unrecognized') return usageError(output, unrecognized(name))
  if (read.kind === 'missing') return usageError(output, missingOption(name, read.option))
  const chosen = asked.choice === undefined ? undefined : read.values.get(asked.choice.option)
  if (chosen !== undefined && asked.choice?.words.includes(chosen) !== true)
    return usageError(output, unrecognized(name))
  const given = tenantOption(read.values)
  if (given === null) return usageError(output, unrecognized(name))
  const loaded = loadLogin(read.values, output, environment)
  if (loaded.kind === 'exit') return loaded.code
  const tenant = given ?? loaded.tenant
  const messageId = environment.services.newId()
  const body = asked.body(read.values, tenant)
  const result = await loaded.link.call(browserProtocol, asked.operation, body as never, messageId)
  if (result.kind === 'rejected') return usageError(output, refusedRequest(name, result.rejection))
  return report(name, result, { messageId, tenant: encodeTenantText(tenant) }, output)
}

const command = (name: string, usage: string, summary: string): CommandSpec => {
  const asked = ASKED[name]
  if (asked === undefined) throw new TypeError(`${name} names no browser operation`)
  return {
    name,
    usage,
    summary,
    run: (args, output, env) => runBrowser(name, asked, args, output, env),
  }
}

export const browserCommands: readonly CommandSpec[] = [
  command(
    'list-browser-tabs',
    '--session <id> [--tenant <tenant>]',
    'List the tabs a session and the sessions it sent out have open in the browser of the tenant: each with its address, its title, the session that opened it, whose hands it is in and whether it is locked.',
  ),
  command(
    'take-browser-tab',
    '--tab <tab> [--tenant <tenant>]',
    'Take a tab over from the agent: it stops there at once and is told; it is yours until you give it back, or nobody touches it for as long as the tenant set.',
  ),
  command(
    'lock-browser-tab',
    '--tab <tab> [--tenant <tenant>]',
    'Stop the agent on a tab at once, or keep a tab you took as it is: nobody uses it until a person unlocks it.',
  ),
  command(
    'unlock-browser-tab',
    '--tab <tab> [--tenant <tenant>]',
    'Take the lock off a tab; it goes on with whoever had it.',
  ),
  command(
    'return-browser-tab',
    '--tab <tab> [--did done|cannot] [--tenant <tenant>]',
    'Give a tab back to the agent, which answers the card it was handed over with: done unless you say you cannot.',
  ),
  command(
    'close-browser-tab',
    '--tab <tab> [--tenant <tenant>]',
    'Close a tab, in whose hands it may be; the agent is told when it was at work there.',
  ),
  command(
    'list-browser-accounts',
    '[--tenant <tenant>]',
    'List the accounts the browser remembers for the tenant: the site, the name and when it was remembered, never the password.',
  ),
  command(
    'list-browser-sites',
    '[--tenant <tenant>]',
    'List the sites the login state shared by the sessions of the tenant is kept for, and whether somebody was on the site when it changed; never a cookie or any other value.',
  ),
  command(
    'delete-browser-account',
    '--site <site> --name <name> [--tenant <tenant>]',
    'Delete an account the browser remembers; the next sign-in on that site asks the person again.',
  ),
]
