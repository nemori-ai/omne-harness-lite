import {
  pluginOfFiber,
  lacksText,
  type HandedEntry,
  type Kept,
  type PluginFailureLine,
  type PluginRefusal,
  type PluginSpot,
  type ReportedPoint,
  type ReportedPort,
} from '@omne-harness/plugin-protocol'
import type { Changes, Described } from '@omne-harness/shell-contract'
import { describe, type Shape } from '@omne-harness/shape'

export type PluginReport = Readonly<{
  name: string
  version: string
  state: 'loaded' | 'failed' | 'held'
  reason: string | null
  /** The plugin waits for these, by name; it says failed to a server that does not know waiting. */
  waiting?: readonly string[]
  refused?: readonly PluginRefusal[]
  failures?: readonly PluginFailureLine[]
  notCarried?: readonly PluginSpot[]
  elsewhere?: readonly PluginSpot[]
}>

type Tree = Readonly<{
  points: readonly ReportedPoint[]
  parts: Described['parts']
  ports?: readonly ReportedPort[]
  handed?: readonly string[]
  entries?: readonly HandedEntry[]
  runtime?: string
}>
export type Reported = Tree & Readonly<{ plugins: readonly PluginReport[]; form?: string }>

const saidForm = (form: Readonly<{ takes: unknown; example: string }>) => ({
  gives: describe(form.takes as Shape, { depth: 2 }).join('; '),
  example: form.example,
})

const saidPorts = (ports: NonNullable<Described['ports']>): readonly ReportedPort[] =>
  ports.map(port => ({
    key: port.key,
    ...(port.example !== undefined && { example: port.example }),
    methods: Object.entries(port.methods)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([name, method]) => ({
        name,
        takes: JSON.stringify(method.takes),
        answers: method.answers,
        ...(method.says !== undefined && { says: method.says }),
      })),
  }))

/** The tree as the protocol tells it: the rules of each point as plain data, its fields as a list in the order of their names. */
export function describedOf({ points, parts, ports }: Described): Tree {
  return {
    parts,
    ...(ports !== undefined && ports.length > 0 && { ports: saidPorts(ports) }),
    points: points.map(({ name, summary, contract, dataKeys, form }): ReportedPoint => {
      const { arity, keyFrom, key, gives, item, resolve, binding, onError, version, revision } =
        contract
      const fields = Object.entries(item.fields)
        .map(([field, kind]) => ({ name: field, kind }))
        .sort((left, right) => (left.name < right.name ? -1 : 1))
      const rules = { arity, keyFrom, key, gives, resolve, binding, onError, version, revision }
      const { scopes } = contract
      const told = {
        ...rules,
        item: { kind: item.kind, fields, shape: JSON.stringify(item.shape) },
        ...(contract.keyShape !== undefined && { keyShape: JSON.stringify(contract.keyShape) }),
        trial: contract.trial,
        example: contract.example ?? null,
        ...(scopes !== undefined && scopes !== 'all' && { scopes }),
        title: contract.title,
      }
      return {
        name,
        summary,
        contract: told,
        ...(dataKeys === undefined ? {} : { dataKeys }),
        ...(form === undefined ? {} : { form: saidForm(form) }),
      }
    }),
  }
}

/** How each plugin with an outcome stands, by name. A loaded one that does not count somewhere says where and with whom. */
export function reportsOf(
  states: ReadonlyMap<string, Kept>,
  conflicts: Changes['conflicts'],
  refusedOf: (name: string) => readonly PluginRefusal[] = () => [],
  notCarriedOf: (name: string) => readonly PluginSpot[] = () => [],
  failedOf: (name: string) => readonly PluginFailureLine[] = () => [],
): readonly PluginReport[] {
  const clash = (plugin: string): string | null => {
    const at = conflicts.find(each => each.by.some(by => pluginOfFiber(by) === plugin))
    if (at === undefined) return null
    const others = at.by.filter(other => pluginOfFiber(other) !== plugin).join(', ')
    return `${at.point} ${at.key} is put as well by ${others}: neither counts`
  }
  const told = (report: PluginReport): PluginReport => {
    const refused = refusedOf(report.name)
    const notCarried = notCarriedOf(report.name)
    const failures = failedOf(report.name)
    return {
      ...report,
      ...(refused.length > 0 && { refused }),
      ...(failures.length > 0 && { failures }),
      ...(notCarried.length > 0 && { notCarried }),
    }
  }
  return [...states]
    .flatMap(([name, state]): PluginReport[] => {
      if (state.kind === 'loading') return []
      const { version, kind } = state
      if (kind === 'waiting') {
        const waiting = state.lacks.map(lack => lack.name)
        return [
          {
            name,
            version,
            state: 'failed',
            reason: `waits for ${lacksText(state.lacks)}`,
            waiting,
          },
        ]
      }
      const reason = kind === 'failed' ? state.reason : clash(name)
      return [{ name, version, state: kind, reason }]
    })
    .map(told)
    .sort((left, right) => (left.name < right.name ? -1 : 1))
}

const waitsFor = (report: PluginReport, spots: readonly PluginSpot[]): PluginReport => {
  if (spots.length === 0 || report.state !== 'loaded' || report.reason !== null) return report
  const waiting = [...new Set(spots.map(spot => spot.point))]
  return {
    ...report,
    state: 'failed',
    reason: `waits for point ${waiting.join(', point ')}`,
    waiting,
  }
}

export function beforeRevisionEleven(told: Reported): Reported {
  const { ports: _ports, ...reported } = told
  return {
    ...reported,
    points: reported.points.map(({ contract, ...point }) => {
      if (contract === undefined) return point
      const { trial: _trial, keyShape: _keyShape, item, ...rules } = contract
      const { shape: _shape, ...plainItem } = item
      return { ...point, contract: { ...rules, item: plainItem } }
    }),
  }
}

export function beforeRevisionTen(told: Reported): Reported {
  const { entries: _entries, runtime: _runtime, ...reported } = beforeRevisionEleven(told)
  return reported
}

export function beforeRevisionNine(told: Reported): Reported {
  const reported = beforeRevisionTen(told)
  return {
    ...reported,
    plugins: reported.plugins.map(({ failures: _failures, ...rest }) => rest),
  }
}

export function beforeRevisionEight(told: Reported): Reported {
  const reported = beforeRevisionNine(told)
  return {
    ...reported,
    plugins: reported.plugins.map(({ notCarried = [], ...rest }) => {
      const elsewhere = notCarried.filter(spot => spot.key !== '')
      const told = elsewhere.length === 0 ? rest : { ...rest, elsewhere }
      return waitsFor(told, notCarried.length === elsewhere.length ? [] : notCarried)
    }),
  }
}

export function beforeRevisionSeven(told: Reported): Reported {
  const { form: _form, ...reported } = beforeRevisionEight(told)
  return {
    ...reported,
    plugins: reported.plugins.map(({ elsewhere = [], ...rest }) => waitsFor(rest, elsewhere)),
  }
}

/** The same report for a server before revision 6 of plugin/v1: a part does not say why its other depths are closed. */
export function beforeRevisionSix(told: Reported): Reported {
  const reported = beforeRevisionSeven(told)
  return { ...reported, parts: reported.parts.map(({ closed: _closed, ...part }) => part) }
}

export const ladderOf = (reported: Reported): readonly Reported[] => [
  reported,
  beforeRevisionEleven(reported),
  beforeRevisionTen(reported),
  beforeRevisionNine(reported),
  beforeRevisionEight(reported),
  beforeRevisionSeven(reported),
  beforeRevisionSix(reported),
  beforeRevisionFour(reported),
  beforeRevisionThree(reported),
]

export function beforeRevisionFour(told: Reported): Reported {
  const reported = beforeRevisionSix(told)
  return {
    ...reported,
    plugins: reported.plugins.map(({ refused: _refused, ...rest }) => rest),
    points: reported.points.map(({ contract, ...point }) => {
      if (contract === undefined) return point
      const { title: _title, ...rules } = contract
      return { ...point, contract: rules }
    }),
  }
}

/** The same report for a server before revision 3 of plugin/v1: a waiting plugin is told as failed with the reason alone, and nothing of revision 3 is said. */
export function beforeRevisionThree(told: Reported): Reported {
  const { handed: _handed, ...reported } = beforeRevisionFour(told)
  return {
    ...reported,
    plugins: reported.plugins.map(({ waiting: _waiting, ...rest }) => rest),
    points: reported.points.map(({ form: _form, contract, ...point }) => {
      if (contract === undefined) return point
      const { scopes: _scopes, ...rules } = contract
      return { ...point, contract: rules }
    }),
  }
}

/** Tells what differs from what was last taken, one telling at a time; what changed meanwhile is told right after one that was taken. */
export function createReporter(
  tell: () => Reported,
  send: (reported: Reported) => Promise<boolean>,
): Readonly<{ touch(): void; anew(): void; stop(): void }> {
  let taken: string | undefined
  let round = 0
  let sending = false
  let pending = false
  let stopped = false
  const touch = (): void => {
    if (stopped) return
    if (sending) {
      pending = true
      return
    }
    const reported = tell()
    const text = JSON.stringify(reported)
    if (text === taken) return
    sending = true
    pending = false
    const at = round
    void send(reported)
      .catch(() => false)
      .then(took => {
        sending = false
        if (took && at === round) {
          taken = text
          touch()
        } else if (pending) {
          pending = false
          touch()
        }
      })
  }
  return {
    touch,
    /** The server knows nothing of what was told before: all of it is told the next time. */
    anew() {
      taken = undefined
      round += 1
    },
    stop() {
      stopped = true
    },
  }
}
