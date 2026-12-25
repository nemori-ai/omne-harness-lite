/** @module-tag slow */
// Slow, and asked for by name: OMNE_CERTIFY is a file. Goes round and round the steps that can be taken back, in a window
// of each kind behind that of the person, and adds to that file how often each way was gone and what it touched.
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Cell } from '@omne-harness/computer/testing'
import type { ActStep, Allowed } from '@omne-harness/computer-contract'
import { judgeSeat } from '@omne-harness/computer-testbed'
import { DEFAULT_ACTING_POLICY } from '@omne-harness/computer'
import { MODERN, SUBJECT } from '@omne-harness/computer-testbed/apps'
import { MAY_USE_THE_SCREEN, Stage, type Running } from '@omne-harness/computer-testbed/stage'
import { describe, expect, it } from 'vitest'
import { ofPrograms, realDesktop, type Done } from './real-desktop.ts'

const FILE = process.env['OMNE_CERTIFY']
/** Only these sorts of steps, where the rest were seen often enough. */
const ONLY = new RegExp(process.env['OMNE_CERTIFY_ONLY'] ?? '', 'u')
/** Nanoseconds, as the witness counts. */
const NEAR = 1e8
const SECONDS = Number(process.env['OMNE_CERTIFY_SECONDS'] ?? 240)
type Of = (role: RegExp, name?: RegExp, nth?: number) => string | undefined
/** Pixels of the last picture, by shares of it, or by the name the window itself gave the place. */
type At = (x: number | string, y?: number) => readonly [number, number] | undefined
type Making = (of: Of, round: number, at: At) => readonly (ActStep | undefined)[]

const on = <R, T>(ref: R | undefined, make: (ref: R) => T): T | undefined =>
  ref === undefined ? undefined : make(ref)
const click = (
  ref: string | undefined,
  held: readonly ('cmd' | 'shift')[] = [],
  times: 1 | 2 = 1,
) => on(ref, at => ({ do: 'click', on: at, times, held }) as const)
const TEXT = /^text area$|^text field$/u

const ROUND: Making = (of, round, at) => [
  click(of(/^button$/u, /^Press$/u)),
  click(of(/^check box$/u)),
  on(of(/^check box$/u), ref => ({ do: 'set', on: ref, to: 'off' })),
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
  { do: 'press', key: 'j', held: ['cmd'] },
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
  on(of(/^static text$/u, /^Item 1$/u) ?? of(/^group$/u), ref => ({
    do: 'action',
    on: ref,
    name: 'Flag',
  })),
  on(of(/^slider$/u), ref => ({ do: 'action', on: ref, name: 'Increment' })),
  { do: 'menu', path: ['File', 'Mark'] },
  on(of(/^slider$/u), from => ({ do: 'drag', from, to: at(round % 2 === 0 ? 0.6 : 0.4, 0.5)! })),
  { do: 'click', on: at(0.5, 0.985)!, times: 1, held: [] },
  { do: 'drag', from: at(0.3, 0.985)!, to: at(0.6, 0.985)! },
  on(at('field'), place => ({
    do: 'fill',
    on: place,
    text: `by sight ${String(round)}`,
    where: 'all',
    finish: 'enter',
  })),
  { do: 'window', to: [round % 2 === 0 ? 480 : 500, round % 2 === 0 ? 500 : 520] },
]

type Kind = Readonly<{
  surface: string
  allowed: Allowed
  /** Whether it is an application of documents, that can be handed files. */
  documents?: true
  open: (
    stage: Stage,
    options: Readonly<Record<string, string | number>>,
  ) => Promise<Readonly<{ window: Pick<Running, 'lines'> }>>
}>
const ordinary = (app: string): Allowed => ({ app, class: 'ordinary', site: null })
const electron = createRequire(import.meta.resolve('@omne-harness/computer-testbed/stage'))(
  'electron',
) as string
const KINDS: readonly Kind[] = [
  {
    surface: 'native',
    allowed: ordinary(SUBJECT.name),
    documents: true,
    open: (stage, of) => stage.subject({ trial: 'subject', documents: 'yes', ...of }),
  },
  { surface: 'swiftui', allowed: ordinary(MODERN.name), open: (stage, of) => stage.modern(of) },
  {
    surface: 'page',
    allowed: { app: 'Electron', class: 'sensitive', site: null },
    open: (stage, of) => stage.web(electron, of, 'bench-shell'),
  },
]

describe('every way that is gone', { skip: !MAY_USE_THE_SCREEN || FILE === undefined }, () => {
  it.for(KINDS)(
    'is counted in a window of the kind $surface',
    { timeout: (SECONDS + 60) * 1000 },
    async ({ surface, allowed, documents, open }, context) => {
      const stage = new Stage()
      const place = realpathSync(mkdtempSync(join(tmpdir(), 'computer-certify-')))
      const papers = ['one.txt', 'two.txt'].map(name => join(place, name))
      for (const paper of papers) writeFileSync(paper, 'words\n')
      let files = 0
      const done: Done[] = []
      const { helper, desktop, account, textOf } = realDesktop(
        undefined,
        each => done.push(each),
        undefined,
        // What an application makes of a step is not what is counted here.
        { acting: { ...DEFAULT_ACTING_POLICY, settleMs: 100 } },
      )
      try {
        const { window: subject } = await open(stage, {
          seconds: SECONDS + 40,
          left: 340,
          top: 120,
        })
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
        const pictured = async (): Promise<At> => {
          const shot = await desktop.shot('mine', 's', {
            allowed,
            window,
            scope: null,
            longSide: 1400,
          })
          if (shot.kind === 'refused') return () => undefined
          const { width, height } = shot.value.image
          const places = subject.lines().findLast(({ kind }) => kind === 'places')?.['places']
          return (x, y = 0) => {
            if (typeof x === 'number') return [width * x, height * y]
            const box = (places as Record<string, readonly number[]> | undefined)?.[x]
            const [left, top, wide, high] = box ?? []
            const dense = width / size.width
            return left === undefined
              ? undefined
              : [(left + wide! / 2) * dense, (top! + high! / 2) * dense]
          }
        }
        const size = { width: opened.value.window.width }
        for (
          ;
          performance.now() < until &&
          judged().disturbances.every(({ part }) => part === 'pointer');
          round += 1
        ) {
          if (documents && ONLY.test('file')) {
            const file = papers[round % 2]!
            const handed = await desktop.open('mine', 's', { allowed, window: null, file })
            if (handed.kind === 'given') files += 1
            else refused.set(`file ${handed.refusal.why}`, 1)
          }
          const lines = (await textOf('s', window, 'structure', allowed)).split('\n')
          const items = lines.flatMap(line => {
            const [, role, name, ref] = /^\s*(.+?) (".*?") ref=(\S+)/u.exec(line) ?? []
            return ref === undefined
              ? []
              : [{ role: role!, name: JSON.parse(name!) as string, ref }]
          })
          const of: Of = (role, name = /(?:)/u, nth = 0) =>
            items.filter(each => role.test(each.role) && name.test(each.name))[nth]?.ref
          for (const step of ROUND(of, round, await pictured())) {
            if (step === undefined || !ONLY.test(step.do)) continue
            const input = { allowed, window, steps: [step], look: false }
            if (step.do === 'window' && Array.isArray(step.to)) size.width = step.to[0] as number
            const acted = await desktop.act('mine', 's', input)
            const [said] = acted.kind === 'given' ? acted.value.steps : []
            if (said === undefined || said.end === 'refused') {
              const why = `${step.do} ${said === undefined ? JSON.stringify(acted) : said.why}`
              refused.set(why, (refused.get(why) ?? 0) + 1)
            }
          }
        }
        const { disturbances, blind } = judged()
        // Whoever moved the pointer while a step was under way cannot be told, so that step proves nothing.
        const moved = disturbances.filter(({ part }) => part === 'pointer').map(({ t }) => t)
        const others = ofPrograms({ disturbances, blind, awake: true })
        const seen = done.filter(
          ({ answer, from: began, to }) =>
            (answer.kind === 'sent' || answer.kind === 'broken-off') &&
            !blind.some(gap => gap.from < to && gap.to > began) &&
            !moved.some(at => at > began - NEAR && at < to + NEAR),
        )
        const cells: Partial<Record<Cell, number>> = documents ? { 'native file': files } : {}
        const ways: Record<string, number> = documents ? { file: files } : {}
        for (const { step } of seen) {
          const spot = 'at' in step ? step.at : 'from' in step ? step.from : undefined
          const on_ = spot !== undefined && 'point' in spot ? 'picture' : surface
          const cell = `${on_} ${step.do}` as Cell
          cells[cell] = (cells[cell] ?? 0) + 1
          ways[step.do] = (ways[step.do] ?? 0) + 1
        }
        // The person went somewhere else in the middle of it.
        const isVoid = disturbances.some(({ part }) => part !== 'pointer') && others.length === 0
        const at = new Date().toISOString()
        const row = {
          at,
          surface,
          app: allowed.app,
          void: isVoid,
          rounds: round,
          ways: isVoid ? {} : ways,
          cells,
        }
        const unseen = done.length - seen.length
        const all = {
          ...row,
          unseen,
          refused: Object.fromEntries(refused),
          off: account.ways,
          disturbances: others,
        }
        appendFileSync(FILE!, `${JSON.stringify(all)}\n`)
        process.stdout.write(`${JSON.stringify(all)}\n`)
        for (const { t } of others)
          for (const { step, answer, from: began, to } of done.filter(
            each => Math.abs(each.from - t) < 3e9,
          ))
            process.stdout.write(
              `${step.do} ${JSON.stringify(answer)} from ${String((began - t) / 1e6)} to ${String((to - t) / 1e6)}\n`,
            )
        if (isVoid) return context.skip('the person was at the pointer: counted for nothing')
        expect(others).toEqual([])
        expect(account.ways).toEqual({})
      } finally {
        await helper.close()
        await stage.close()
        rmSync(place, { recursive: true, force: true })
      }
    },
  )
})
