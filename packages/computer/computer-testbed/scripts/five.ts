// node scripts/five.ts [times] [out.json]: the five ways of acting nobody had tried, in a native window and in a web
// shell, while the person types in a window of theirs. It says what took effect and what of the seat was touched.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { countKeys, judgeSeat, type Line } from '../src/index.ts'
import { Stage } from '../src/stage.ts'

const electron = createRequire(import.meta.url)('electron') as string
const times = Number(process.argv[2] ?? 20)
type Place = readonly [x: number, y: number, width: number, height: number]
type Host = 'native' | 'web'

/** From where to where each way goes, in the place its window names. */
const WAYS: Readonly<Record<string, (place: Place) => readonly [number, number, number, number]>> =
  {
    scroll: ([x, y, w, h]) => [x + w / 2, y + h / 2, 0, 0],
    drag: ([x, y, w, h]) => [x + w * 0.07, y + h / 2, x + w * 0.9, y + h / 2],
    select: ([x, y]) => [x + 10, y + 9, x + 180, y + 9],
    hover: ([x, y, w, h]) => [x - 8, y - 8, x + w / 2, y + h / 2],
    click: ([x, y, w, h]) => [x + w / 2, y + h / 2, 0, 0],
  }

/** The ways that take effect only in the window that has the keyboard inside its application. */
const KEY_FIRST: ReadonlySet<string> = new Set(['drag', 'select', 'hover'])

async function tryWay(host: Host, way: string, own: boolean) {
  const stage = new Stage()
  try {
    const seconds = 60
    let subject: Awaited<ReturnType<Stage['person']>>
    let person: typeof subject
    if (own) {
      person =
        host === 'native'
          ? await stage.person({ second: 'trial', seconds })
          : await stage.web(electron, { work: 'yes', seconds })
      subject = person
    } else {
      subject =
        host === 'native'
          ? await stage.subject({ show: 'trial', seconds })
          : await stage.web(electron, { seconds })
      person = await stage.person({ seconds })
    }
    const told = await subject.window.first('places')
    const place = (told['places'] as Readonly<Record<string, Place>>)[way]!
    const [x, y, x2, y2] = WAYS[way]!(place)
    const witness = stage.hand('witness', { seconds: 40 })
    const from = (await witness.first('awake')).t
    const keys = Math.ceil((times * (way === 'select' ? 750 : 330)) / 60)
    const typing = stage.hand('person', { person: person.pid, keys })
    await typing.first('typed')
    const target = { target: subject.pid, window: Number(told['window']) }
    const acts = await stage
      .hand('try', {
        what: way,
        ...target,
        x,
        y,
        x2,
        y2,
        times,
        key: KEY_FIRST.has(way) ? 'yes' : 'no',
      })
      .done()
    const typed = await typing.done()
    const lines = person.window.lines()
    const work = (await person.window.first('ready'))['window']
    const astray = lines.filter(line => line.kind === 'key' && (line['window'] ?? work) !== work)
    const seat = {
      lines: witness.lines(),
      window: lines,
      person: person.pid,
      from,
      to: typed.at(-1)!.t,
    }
    const verdict = judgeSeat(seat)
    const effects = subject.window
      .lines()
      .filter(line => line.kind === 'effect' && line['what'] === way)
    const within = (at: Line, end: Line) => effects.some(({ t }) => t >= at.t && t <= end.t)
    const tries = acts.filter(line => line.kind === 'try')
    const ends = acts.filter(line => line.kind === 'tried')
    const { sent, lost, strange } = countKeys(typed, lines)
    return {
      host,
      way: own ? `${way}, same application` : way,
      tried: tries.length,
      took: tries.filter((one, at) => within(one, ends[at]!)).length,
      awake: verdict.awake,
      blind: verdict.blind.length,
      touched: verdict.disturbances.map(({ part, what }) => `${part}: ${what}`),
      keys: { sent, lost: lost.length, strange: strange.length, astray: astray.length },
      stopped: [...acts, ...typed].filter(line => line.kind === 'stopped').map(line => line['why']),
    }
  } finally {
    await stage.close()
  }
}

const rows = []
for (const host of (process.argv[4]?.split(',') ?? ['native', 'web']) as Host[]) {
  const plan = ['scroll', 'drag', 'select', 'hover'].map(way => [way, false] as const)
  const same = ['click', 'scroll', 'select'].map(way => [way, true] as const)
  for (const [way, own] of [...plan, ...same]) {
    const row = await tryWay(host, way, own).catch((error: unknown) => ({
      host,
      way,
      own,
      failed: String(error),
    }))
    rows.push(row)
    process.stdout.write(`${JSON.stringify(row)}\n`)
  }
}
if (process.argv[3] !== undefined)
  writeFileSync(process.argv[3], `${JSON.stringify(rows, null, 1)}\n`)
