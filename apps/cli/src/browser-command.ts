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
type Name = Exclude<keyof Operations, 'read-tab-picture' | 'replace-remembered' | 'clear-identity'>

type Asked = Readonly<{
  operation: Name
  options: readonly ('--session' | '--tab' | '--site' | '--name')[]
  body: (values: Option, tenant: TenantId) => BodyOf<Operations[Name]>
}>

const ofTab = (operation: 'show-tab' | 'hide-tab' | 'return-tab'): Asked => ({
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
  'show-browser-tab': ofTab('show-tab'),
  'hide-browser-tab': ofTab('hide-tab'),
  'return-browser-tab': ofTab('return-tab'),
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
    accepted: [...asked.options, '--tenant', serverOption],
    required: asked.options,
  })
  if (read.kind === 'unrecognized') return usageError(output, unrecognized(name))
  if (read.kind === 'missing') return usageError(output, missingOption(name, read.option))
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
    'List the tabs a session has open in the browser of the tenant: each with its address, its title, and whether the agent or the person holds it.',
  ),
  command(
    'show-browser-tab',
    '--tab <tab> [--tenant <tenant>]',
    'Show the window of a tab on this machine and take the tab from the agent; refused when nobody is at the machine of the browser.',
  ),
  command(
    'hide-browser-tab',
    '--tab <tab> [--tenant <tenant>]',
    'Put the window of a tab away; the tab stays with whoever holds it.',
  ),
  command(
    'return-browser-tab',
    '--tab <tab> [--tenant <tenant>]',
    'Give a tab back to the agent; refused while the card it was handed over with still waits.',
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
