import type { Handler, Ready } from './commands.ts'
import type { StockedPlugin, StockInstalled } from './port.ts'
import type { ArgumentsOf } from './protocol.ts'
import {
  changed,
  columns,
  denied,
  done,
  silent,
  TOOL,
  unsettled,
  wrong,
  type Answer,
} from './results.ts'
import { NEXT_STEP, reused } from './text.ts'

const PLUGIN = 'plugin'
const AWAY = 'what this deployment carries cannot be read now'

const revisionOf = ({ source }: Ready): string | null => {
  try {
    return source.revision()
  } catch {
    return null
  }
}

const settle = async <T>(ask: () => Promise<T> | undefined): Promise<T | undefined> => {
  try {
    return await ask()
  } catch {
    return undefined
  }
}

const RUNS = { client: "in the person's client", server: 'on the server' } as const

/** What installing one would bring, a line for each thing a person would want to know. */
function stockedLines({ name, summary, places, needs, hosts }: StockedPlugin): readonly string[] {
  const sides = (['client', 'server'] as const).filter(side =>
    places.some(place => place.code && place.side === side),
  )
  const code =
    sides.length === 0
      ? 'only data'
      : `code that runs ${sides.map(side => RUNS[side]).join(' and ')}`
  return [
    `${name}   ${summary}`,
    ...columns(
      places.map(({ point, key, title }) => [
        `    ${point} ${key}`.trimEnd(),
        title === null ? '' : title,
      ]),
    ),
    `    brings ${code}${needs.length === 0 ? '' : `; uses ${needs.join(', ')}`}${hosts.length === 0 ? '' : `; connects to ${hosts.join(', ')}`}`,
  ]
}

const HELD_AS: Readonly<Record<Exclude<StockedPlugin['standing'], 'absent'>, string>> = {
  held: 'is held already and enabled; show says whether it is in effect',
  disabled: 'is held already and disabled; enable puts it back in effect',
  other: 'is held in another version; install with replace true takes the version carried here',
}

const NONE_LEFT = [
  'It carries nothing else, and this tool knows of no other place to get one.',
  'Two ways are left: write one and publish it, or ask the person for one to publish. Say plainly that none was ready.',
]

/** What the deployment carries and this tenant does not hold, found by what it is for. */
export const listStocked: Handler<'list'> = async (ready, { category, after, limit, key }) => {
  if (category !== undefined && category !== PLUGIN)
    return wrong(
      'available',
      true,
      `leave it out for ${category}: only plugin comes ready to install`,
    )
  if (after !== undefined || limit !== undefined)
    return wrong(
      after === undefined ? 'limit' : 'after',
      after ?? limit,
      'leave it out with available: all of them are listed',
    )
  const read = await settle(() => ready.source.stock?.()?.find(key))
  if (read === undefined) return silent(AWAY)
  if (read.kind !== 'read') return read.kind === 'denied' ? denied() : silent(AWAY)
  const free = read.plugins.filter(({ standing }) => standing === 'absent')
  const held = read.plugins.flatMap(({ name, standing }) =>
    standing === 'absent' ? [] : [`${name} ${HELD_AS[standing]}.`],
  )
  const asked = key === undefined ? '' : ` for ${key}`
  const head = `This deployment carries ${free.length === 0 ? 'no plugin' : `${String(free.length)} ${free.length === 1 ? 'plugin' : 'plugins'}`}${asked} that this tenant could install.`
  const next =
    free.length > 0
      ? [`Install one with ${TOOL} install and its name.`]
      : held.length === 0
        ? NONE_LEFT
        : []
  return done('list', [head, ...free.flatMap(stockedLines), ...held, ...next], revisionOf(ready))
}

type Params = ArgumentsOf<'install'>['params']

function refused({ id, name }: Params, outcome: StockInstalled): Answer {
  switch (outcome.kind) {
    case 'not-stocked':
      return wrong(
        'name',
        name,
        `this deployment carries no plugin of that name; ${TOOL} list with available true shows those it carries`,
      )
    case 'differs':
      return wrong(
        'replace',
        undefined,
        `this tenant holds another version of ${name} (${outcome.held}; carried here: ${outcome.stocked}), perhaps changed by the person. It stays as it is. Give replace true only when the person wants this one in its place; the version held now stays in its history`,
      )
    case 'denied':
      return denied()
    case 'unavailable':
      return silent()
    case 'unknown':
      return unsettled('install')
    case 'operation-conflict':
      return reused(id)
    case 'conflict':
      return changed(`plugin ${name} changed while this ran; a new try takes a new id`, 'show')
    case 'invalid':
      return wrong('name', name, `it cannot be installed: ${outcome.reason}`)
    default:
      return silent()
  }
}

export const install: Handler<'install'> = async (ready, params) => {
  const { id, name, replace = false } = params
  const stock = await settle(async () => ready.source.stock?.())
  if (stock === undefined) return silent(AWAY)
  const outcome =
    (await settle(() => stock.install({ operationId: id, name, replace }))) ??
    ({ kind: 'unknown', operationId: id } as const)
  if (outcome.kind !== 'installed' && outcome.kind !== 'unchanged') return refused(params, outcome)
  const { version } = outcome
  const isNew = outcome.kind === 'installed' && !outcome.recalled
  const receipt = {
    id,
    category: PLUGIN,
    name,
    version,
    changed: isNew,
    ...(outcome.kind === 'installed'
      ? { recalled: outcome.recalled }
      : { enabled: outcome.enabled }),
  }
  const isOff = outcome.kind === 'unchanged' && !outcome.enabled
  return done(
    'install',
    [
      JSON.stringify(receipt),
      ...(isOff
        ? ['It is held already and disabled. It was not enabled: enable does that.']
        : [
            ...(outcome.kind === 'unchanged' ? ['It was held already, in this very version.'] : []),
            NEXT_STEP,
          ]),
    ],
    revisionOf(ready),
  )
}

/** The names of those held whose version is not the one carried here. */
export async function newerInStock(ready: Ready, category: string): Promise<ReadonlySet<string>> {
  const read = category === PLUGIN ? await settle(() => ready.source.stock?.()?.find()) : undefined
  return new Set(
    read?.kind === 'read'
      ? read.plugins.filter(({ standing }) => standing === 'other').map(({ name }) => name)
      : [],
  )
}
