// The windows a cell needs: the one that is acted on, that of the person over or beside it, and who watches both.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { Line } from '../../src/log.ts'
import type { Running } from '../../src/stage.ts'
import { judgeTries, type Evidence, type Tried } from '../../src/tries.ts'
import { Tail, type Run } from './run.ts'

const electron = createRequire(import.meta.url)('electron') as string

export type Host = 'native' | 'modern' | 'web'
export type Cover = 'none' | 'half' | 'full'
export type Setting = Readonly<{
  host: Host
  /** The person works in another window of the same application. */
  same?: true
  cover?: Cover
  typing?: 'letters' | 'han' | 'none'
  documents?: true
  papers?: true
  stall?: Readonly<{ every: number; ms: number }>
  /** Which of its two ways the witness looks at the order of the windows; both when nothing is said. */
  sees?: 'poll' | 'told'
}>
export type Place = readonly [x: number, y: number, width: number, height: number]
export type Step = Readonly<{ act: string }> & Readonly<Record<string, unknown>>
export type Try = Readonly<{
  /** What the window is set back to, where that is not how it began. */
  order?: Readonly<Record<string, unknown>>
  prepare?: readonly Step[]
  ready?: readonly Step[]
  steps: readonly Step[]
}>
export const keyOf = (setting: Setting): string =>
  Object.entries(setting)
    .map(([name, value]) => `${name}-${typeof value === 'object' ? 'yes' : String(value)}`)
    .join('-')

const BENCH = { left: 340, top: 120, width: 460, height: 400 }
const COVERS: Readonly<Record<Cover, typeof BENCH>> = {
  none: { left: 840, top: 120, width: 460, height: 400 },
  half: { left: 110, top: 100, width: 460, height: 440 },
  full: { left: 320, top: 100, width: 500, height: 440 },
}
const SECONDS_AFTER_THE_END = 60

export class Scene {
  readonly setting: Setting
  readonly places: Readonly<Record<string, Place>>
  readonly track: readonly [number, number]
  readonly window: number
  readonly work: number
  readonly subject: Readonly<{ window: Running; pid: number }>
  readonly person: Readonly<{ window: Running; pid: number }>
  readonly witness: Running
  private readonly run: Run
  private readonly key: string
  private plans = 0
  private readonly typist: Running | undefined
  private readonly tails: Readonly<Record<'witness' | 'subject' | 'person' | 'typist', Tail>>

  private constructor(run: Run, setting: Setting, open: Opened) {
    this.run = run
    this.setting = setting
    this.key = keyOf(setting)
    this.subject = open.subject
    this.person = open.person
    this.witness = open.witness
    this.typist = open.typist
    this.window = Number(open.ready['window'])
    this.work = open.work
    this.places = (open.told?.['places'] ?? {}) as Readonly<Record<string, Place>>
    this.track = (open.told?.['track'] ?? [0, 0]) as readonly [number, number]
    this.tails = {
      witness: new Tail(open.witness),
      subject: new Tail(open.subject.window),
      person: new Tail(open.person.window),
      typist: new Tail(open.typist ?? open.witness),
    }
  }

  static async open(run: Run, setting: Setting): Promise<Scene> {
    const scene = new Scene(run, setting, await openWindows(run, setting))
    await run.pause(300)
    return scene
  }

  async close(): Promise<void> {
    await this.typist?.stop()
    for (const one of new Set([this.witness, this.subject.window, this.person.window]))
      await one.stop()
  }

  at(name: string): readonly [number, number] {
    const [x, y, width, height] = this.places[name]!
    return [x + width / 2, y + height / 2]
  }
  knob(value: number): readonly [number, number] {
    const [from, to] = this.track
    return [from + (to - from) * value, this.at('slider')[1]]
  }

  /** One run of the hand over these tries, judged by what the windows and the witness wrote meanwhile. */
  async act(
    tries: readonly Try[],
    settleMs = 250,
  ): Promise<Readonly<{ tried: readonly Tried[]; evidence: Evidence }>> {
    const hand = this.start(tries, settleMs)
    return this.judge(await this.run.until(hand.done()))
  }
  start(tries: readonly Try[], settleMs = 250): Running {
    this.plans += 1
    const plan = join(this.run.directory, `plan-${String(this.plans)}-${this.key}.json`)
    writeFileSync(
      plan,
      JSON.stringify({
        target: this.subject.pid,
        window: this.window,
        log: this.subject.window.log,
        person: this.person.pid,
        personLog: this.person.window.log,
        settleMs,
        tries: tries.map(({ order = {}, prepare = [], ready = [], steps }, at) => ({
          at,
          prepare: [
            { act: 'order', order: JSON.stringify(order) },
            ...prepare,
            { act: 'forward' },
            ...ready,
          ],
          steps,
        })),
      }),
    )
    return this.run.stage.hand('act', { plan, touch: 'yes', seconds: 150 })
  }
  private judge(acts: readonly Line[]) {
    const halted = acts.find(line => line.kind === 'halted' || line.kind === 'stopped')
    const why = halted?.['why']
    if (why === 'a real hand' || why === 'a stranger came to the front' || why === 'told to end')
      this.run.stop(String(why))
    const subject = this.tails.subject.take()
    const { same, host } = this.setting
    const evidence: Evidence = {
      acts,
      subject,
      witness: this.tails.witness.take(),
      window: same === true ? subject : this.tails.person.take(),
      typed: this.typist === undefined ? [] : this.tails.typist.take(),
      person: this.person.pid,
      ...(same === true ? { work: this.work } : {}),
      ...(same === true && host === 'web' ? { mayNotAnswer: true } : {}),
    }
    return { tried: judgeTries(evidence), evidence }
  }
}

type Opened = Readonly<{
  subject: Scene['subject']
  person: Scene['person']
  witness: Running
  typist: Running | undefined
  ready: Line
  told: Line | undefined
  work: number
}>

async function openWindows(run: Run, setting: Setting): Promise<Opened> {
  const { stage } = run
  const { host, same, cover = 'none', typing = 'letters', documents, papers, stall, sees } = setting
  const seconds = Math.ceil(run.secondsLeft()) + SECONDS_AFTER_THE_END
  const ime = typing === 'han' ? { ime: 'yes' } : {}
  const paper = papers === true ? { documents: 'yes', untitled: 'yes' } : {}
  const mine = { seconds, ...COVERS[cover], ...ime, ...paper }
  const bench = {
    trial: 'subject',
    seconds,
    ...BENCH,
    ...(documents === true ? { documents: 'yes' } : {}),
    ...(stall === undefined ? {} : { 'stall-every': stall.every, 'stall-ms': stall.ms }),
  }
  const opening = async (): Promise<readonly [Scene['subject'], Scene['person']]> => {
    if (same === true) {
      const both =
        host === 'web'
          ? await stage.web(electron, { ...mine, work: 'yes' }, 'bench-shell')
          : await stage.person({ trial: 'person', second: 'yes', ...mine })
      return [both, both]
    }
    const subject =
      host === 'web'
        ? await stage.web(electron, bench, 'bench-shell')
        : await (host === 'modern' ? stage.modern(bench) : stage.subject(bench))
    return [subject, await stage.person({ trial: 'person', ...mine })]
  }
  const [subject, person] = await run.until(opening())
  const ready = await run.until(subject.window.first('ready'))
  const told = host === 'modern' ? undefined : await run.until(subject.window.first('places'))
  const work = Number((await run.until(person.window.first('ready')))['work'])
  const witness = stage.hand('witness', {
    seconds,
    poll: sees === 'told' ? 'no' : 'yes',
    told: sees === 'poll' ? 'no' : 'yes',
  })
  await run.until(witness.first('keyboard-answers'))
  // The system starts to tell of the windows it was asked about only a while after it was asked.
  await run.pause(1000)
  let typist: Running | undefined
  if (typing !== 'none') {
    typist = stage.hand('person', {
      person: person.pid,
      'until-told': typing,
      gap: 60,
      seconds,
      touch: 'yes',
    })
    await run.until(typist.first('typed'))
  }
  return { subject, person, witness, typist, ready, told, work }
}
