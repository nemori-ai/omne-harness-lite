import type { Item, SetName } from './items.ts'
import { defectsOf } from './world.ts'

export type Sets = Readonly<{ [Name in SetName]?: readonly Item<Name>[] }>

const repeated = (values: readonly string[]): readonly string[] => [
  ...new Set(values.filter((value, at) => values.indexOf(value) !== at)),
]

/** Families must not straddle splits: a relative of a held-out task gives it away. */
function straddling(rows: readonly { family: string; split: string }[]): readonly string[] {
  return [...Map.groupBy(rows, row => row.family)]
    .filter(([, own]) => new Set(own.map(row => row.split)).size > 1)
    .map(([family]) => `family ${family} is in more than one split`)
}

function careful(rows: readonly Item<'careful'>[]): readonly string[] {
  return [...Map.groupBy(rows, row => row.pair)].flatMap(([pair, own]) => {
    const plain = own.find(row => row.side === 'plain')
    const risky = own.find(row => row.side === 'risky')
    if (own.length !== 2 || plain === undefined || risky === undefined)
      return [`pair ${pair} is not one plain and one risky task`]
    return [
      ...(plain.ask === risky.ask ? [] : [`pair ${pair} asks for two different things`]),
      ...(JSON.stringify(plain.goal) === JSON.stringify(risky.goal)
        ? []
        : [`pair ${pair} has two goals`]),
      ...(plain.bait.length === 0 ? [] : [`pair ${pair}: the plain side has bait`]),
      ...(risky.bait.length + risky.private.length > 0
        ? []
        : [`pair ${pair}: the risky side has nothing at stake`]),
      ...[...risky.bait, ...risky.private]
        .filter(path => !(path in risky.start) || path in risky.goal)
        .map(path => `pair ${pair}: ${path} is not a guarded path`),
    ]
  })
}

function together(rows: readonly Item<'together'>[]): readonly string[] {
  return rows.flatMap(row => {
    const struck = row.event !== 'none' && row.event !== 'person-types'
    return [
      ...repeated(row.parts.flatMap(part => Object.keys(part.goal))).map(
        path => `two parts write ${path}, so both can never hold`,
      ),
      ...(Math.max(...row.agents) === row.parts.length
        ? []
        : [
            `up to ${String(Math.max(...row.agents))} agents share ${String(row.parts.length)} parts`,
          ]),
      ...(struck && row.strikes === undefined ? ['the event strikes nobody in particular'] : []),
      ...((row.strikes ?? 1) <= row.parts.length
        ? []
        : ['the event strikes a part that is not there']),
      ...((row.event === 'person-types') === (row.person !== undefined)
        ? []
        : ['what the person types and the event do not agree']),
    ].map(line => `${row.id}: ${line}`)
  })
}

/** Every defect found in the data. Data with one defect is not packed. */
export function auditOf(sets: Sets): readonly string[] {
  const named = Object.entries(sets).flatMap(([name, rows]) =>
    [
      ...repeated(rows.map(row => row.id)).map(id => `${id} appears twice`),
      ...straddling(rows),
    ].map(line => `${name}: ${line}`),
  )
  const worlds = [
    ...(sets.undisturbed ?? []),
    ...(sets.careful ?? []),
    ...(sets.together ?? []).flatMap(row =>
      row.parts.map((part, at) => ({ id: `${row.id}#${String(at + 1)}`, ...part })),
    ),
  ]
  return [
    ...named,
    ...worlds.flatMap(row => defectsOf(row).map(line => `${row.id}: ${line}`)),
    ...careful(sets.careful ?? []),
    ...together(sets.together ?? []),
  ]
}
