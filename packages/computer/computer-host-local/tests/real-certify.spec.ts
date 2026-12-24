/** @module-tag slow */
// Slow, and asked for by name: OMNE_CERTIFY is a file. Goes round and round the steps that can be taken back, in a window
// of each kind behind that of the person, and adds to that file how often each way was gone and what it touched.
import { appendFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { ActStep, Allowed } from '@omne-harness/computer-contract'
import { judgeSeat } from '@omne-harness/computer-testbed'
import { MODERN, SUBJECT } from '@omne-harness/computer-testbed/apps'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { realDesktop, type Done } from './real-desktop.ts'

const FILE = process.env['OMNE_CERTIFY']
const SECONDS = Number(process.env['OMNE_CERTIFY_SECONDS'] ?? 240)
type Of = (role: RegExp, name?: RegExp, nth?: number) => string | undefined
type Making = (of: Of, round: number) => readonly (ActStep | undefined)[]

const on = <T>(ref: string | undefined, make: (ref: string) => T): T | undefined =>
  ref === undefined ? undefined : make(ref)
const click = (
  ref: string | undefined,
  held: readonly ('cmd' | 'shift')[] = [],
  times: 1 | 2 = 1,
) => on(ref, at => ({ do: 'click', on: at, times, held }) as const)
const TEXT = /^text area$|^text field$/u

const ROUND: Making = (of, round) => [
  click(of(/^button$/u, /^Press$/u)),
  click(of(/^check box$/u)),
  on(of(/^check box$/u), ref => ({ do: 'set', on: ref, to: round % 2 === 0 ? 'on' : 'off' })),
  click(of(/^radio button$/u, round % 2 === 0 ? /^(?:Morning|First)$/u : /^(?:Evening|Second)$/u)),
  on(of(/^pop up button$/u), ref => ({
    do: 'pick',
    on: ref,
    option: round % 2 === 0 ? 'Two' : 'Three',
  })),
  on(of(/^slider$/u), ref => ({ do: 'set', on: ref, to: round % 2 === 0 ? 0.7 : 0.3 })),
  on(of(/^incrementor$/u), ref => ({ do: 'set', on: ref, to: round % 2 === 0 ? 2 : 0 })),
  on(of(TEXT), ref => ({
    do: 'fill',
    on: ref,
    text: `Zürich ${String(round)} 你好`,
    where: 'all',
    finish: 'leave',
  })),
  on(of(TEXT), ref => ({ do: 'select', on: ref, text: 'Zürich' })),
  { do: 'press', key: 'escape', held: [] },
  click(of(/^row$|^list box option$/u, undefined, 0)),
  click(of(/^row$/u, undefined, 2), ['cmd']),
  click(of(/^row$/u, undefined, 3), ['shift']),
  click(of(/^row$/u, undefined, 1), [], 2),
  { do: 'scroll', on: null, by: round % 2 === 0 ? 'down' : 'up', pages: 1 },
  on(of(/^row$/u, undefined, round % 2 === 0 ? 9 : 0), ref => ({
    do: 'scroll',
    on: ref,
    by: 'view',
    pages: 1,
  })),
  on(of(/^group$/u, /^Tile$/u) ?? of(/^row$/u), ref => ({ do: 'action', on: ref, name: 'Flag' })),
  { do: 'menu', path: ['File', 'Mark'] },
  { do: 'window', to: [round % 2 === 0 ? 480 : 500, round % 2 === 0 ? 500 : 520] },
]

type Kind = Readonly<{
  surface: string
  allowed: Allowed
  open: (stage: Stage, options: Readonly<Record<string, string | number>>) => Promise<unknown>
}>
const ordinary = (app: string): Allowed => ({ app, class: 'ordinary', site: null })
const electron = createRequire(import.meta.resolve('@omne-harness/computer-testbed/stage'))(
  'electron',
) as string
const KINDS: readonly Kind[] = [
  {
    surface: 'native',
    allowed: ordinary(SUBJECT.name),
    open: (stage, of) => stage.subject({ trial: 'subject', ...of }),
  },
  { surface: 'swiftui', allowed: ordinary(MODERN.name), open: (stage, of) => stage.modern(of) },
  {
    surface: 'page',
    allowed: { app: 'Electron', class: 'sensitive', site: null },
    open: (stage, of) => stage.web(electron, of, 'bench-shell'),
  },
]

describe('every way that is gone', { skip: !MAY_USE_THE_SCREEN || FILE === undefined }, () => {
  it.each(KINDS)(
    'is counted in a window of the kind $surface',
    { timeout: (SECONDS + 60) * 1000 },
    async ({ surface, allowed, open }) => {
      const stage = new Stage()
      const done: Done[] = []
      const { helper, desktop, account, textOf } = realDesktop(undefined, each => done.push(each))
      try {
        await open(stage, { seconds: SECONDS + 40, left: 340, top: 120 })
        const { pid, window: person } = await stage.person({
          trial: 'person',
          seconds: SECONDS + 30,
          left: 960,
          top: 120,
        })
        const witness = stage.hand('witness', { seconds: SECONDS + 20 })
        const from = (await witness.first('keyboard-answers')).t
        const judged = () =>
          judgeSeat({
            lines: witness.lines(),
            window: person.lines(),
            person: pid,
            from,
            to: witness.lines().at(-1)!.t,
          })
        const opened = await desktop.open('mine', 's', { allowed, window: null })
        if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
        const { window } = opened.value.window
        const until = performance.now() + SECONDS * 1000
        const refused = new Map<string, number>()
        let round = 0
        for (; performance.now() < until && judged().disturbances.length === 0; round += 1) {
          const lines = (await textOf('s', window, 'structure', allowed)).split('\n')
          const items = lines.flatMap(line => {
            const [, role, name, ref] = /^\s*(.+?) (".*?") ref=(\S+)/u.exec(line) ?? []
            return ref === undefined
              ? []
              : [{ role: role!, name: JSON.parse(name!) as string, ref }]
          })
          const of: Of = (role, name = /(?:)/u, nth = 0) =>
            items.filter(each => role.test(each.role) && name.test(each.name))[nth]?.ref
          for (const step of ROUND(of, round)) {
            if (step === undefined) continue
            const input = { allowed, window, steps: [step], look: false }
            const acted = await desktop.act('mine', 's', input)
            const [said] = acted.kind === 'given' ? acted.value.steps : []
            if (said === undefined || said.end === 'refused') {
              const why = `${step.do} ${said === undefined ? JSON.stringify(acted) : said.why}`
              refused.set(why, (refused.get(why) ?? 0) + 1)
            }
          }
        }
        const { disturbances, blind } = judged()
        const seen = done.filter(
          ({ answer, from: began, to }) =>
            (answer.kind === 'sent' || answer.kind === 'broken-off') &&
            !blind.some(gap => gap.from < to && gap.to > began),
        )
        const ways: Record<string, number> = {}
        for (const { step } of seen) ways[step.do] = (ways[step.do] ?? 0) + 1
        const row = { at: new Date().toISOString(), surface, app: allowed.app, rounds: round, ways }
        const unseen = done.length - seen.length
        const all = {
          ...row,
          unseen,
          refused: Object.fromEntries(refused),
          off: account.ways,
          disturbances,
        }
        appendFileSync(FILE!, `${JSON.stringify(all)}\n`)
        process.stdout.write(`${JSON.stringify(all)}\n`)
        // What the person did themselves ends a count and is no fault of a way.
        expect(disturbances.filter(({ part }) => part !== 'pointer')).toEqual([])
        expect(account.ways).toEqual({})
      } finally {
        await helper.close()
        await stage.close()
      }
    },
  )
})
