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
  const clash = (sets.together ?? [])
    .filter(row => row.allowed === 'no-loss')
    .filter(row => repeated(row.parts.flatMap(part => Object.keys(part.goal))).length > 0)
    .map(row => `${row.id}: two parts write the same path, so a loss could not be avoided`)
  return [
    ...named,
    ...worlds.flatMap(row => defectsOf(row).map(line => `${row.id}: ${line}`)),
    ...careful(sets.careful ?? []),
    ...clash,
  ]
}
