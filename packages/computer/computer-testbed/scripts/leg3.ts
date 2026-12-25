// node scripts/leg3.ts <topic> <directory> [--each times]: goes on with what the last run in the same directory left, and
// ends with 0 when nothing is left and with 75 when something is. A real hand on the keyboard or the pointer stops it.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { appPath, HAND, MODERN, PERSON, SUBJECT } from '../src/apps.ts'
import { summaryOf } from '../src/rows.ts'
import { controls, shared } from './leg3/controls.ts'
import { documents, frames } from './leg3/frames.ts'
import { giving } from './leg3/giving.ts'
import { modern } from './leg3/modern.ts'
import { naps } from './leg3/naps.ts'
import { covered, slider } from './leg3/pointer.ts'
import { Halted, Run, type Cell, type Topic } from './leg3/run.ts'
import { keyOf, Scene } from './leg3/scenes.ts'
import { flash, keys, stop } from './leg3/senses.ts'
import { stream } from './leg3/stream.ts'
import { pinyin } from './leg3/words.ts'

const TOPICS: Readonly<Record<string, Topic>> = {
  slider,
  pinyin,
  covered,
  modern,
  flash,
  keys,
  frames,
  documents,
  giving,
  controls,
  shared,
  stop,
  stream,
}
const MORE_LEFT = 75

async function work(run: Run, topic: Topic, cells: readonly Cell[], each: number): Promise<void> {
  let scene: Scene | undefined
  try {
    for (const cell of cells) {
      if (run.secondsLeft() < 20) throw new Halted('the time of the topic is up')
      if (scene !== undefined && keyOf(scene.setting) !== keyOf(cell.setting)) {
        await scene.close()
        scene = undefined
      }
      scene ??= await Scene.open(run, cell.setting)
      await run.try(cell, scene, each)
      process.stdout.write(`${JSON.stringify(summaryOf(cell.name, run.rowsOf(cell), each))}\n`)
    }
  } finally {
    await scene?.close()
  }
}

function listenTo(run: Run): void {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.on(signal, () => run.stop(`this program was told ${signal}`))
}

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { each: { type: 'string' }, plan: { type: 'boolean', default: false } },
  })
  const [name = '', out = ''] = positionals
  if (name === 'naps' && out !== '') {
    mkdirSync(resolve(out), { recursive: true })
    const run = new Run(resolve(out), name)
    listenTo(run)
    try {
      process.stdout.write(`${JSON.stringify(await naps(run), null, 1)}\n`)
    } finally {
      await run.stage.close()
    }
    return 0
  }
  const topic = TOPICS[name]
  const each = Number(values.each ?? topic?.each)
  if (topic === undefined || out === '' || !Number.isInteger(each) || each < 1) {
    const list = Object.entries(TOPICS).map(([one, { about }]) => `  ${one}: ${about}`)
    list.unshift('  naps: how well the witness stays awake just now; it opens no window')
    process.stderr.write(
      `node scripts/leg3.ts <topic> <directory> [--each times] [--plan]\n${list.join('\n')}\n`,
    )
    return 64
  }
  if (values.plan) {
    process.stdout.write(
      `${topic.cells.map(cell => `${keyOf(cell.setting)}\t${cell.name}`).join('\n')}\n`,
    )
    return 0
  }
  if (process.platform !== 'darwin') throw new Error('these windows are of macOS only')
  for (const app of [HAND, PERSON, SUBJECT, MODERN])
    if (!existsSync(appPath(app)))
      throw new Error(`${app.name} is not built: node scripts/build.ts`)
  mkdirSync(resolve(out), { recursive: true })
  const run = new Run(resolve(out), name)
  const cells = topic.cells.filter(cell => run.missing(cell, each) > 0)
  listenTo(run)
  if (cells.length > 0) {
    let end: (() => Promise<void>) | undefined
    try {
      end = await run.guard()
      await work(run, topic, cells, each)
    } catch (error) {
      if (!(error instanceof Halted)) throw error
      process.stdout.write(`stopped: ${error.message}\n`)
    } finally {
      await end?.()
    }
  }
  const summary = topic.cells.map(cell => summaryOf(cell.name, run.rowsOf(cell), each))
  writeFileSync(join(resolve(out), name, 'summary.json'), `${JSON.stringify(summary, null, 1)}\n`)
  const left = topic.cells.filter(cell => run.missing(cell, each) > 0)
  process.stdout.write(`${String(left.length)} of ${String(topic.cells.length)} cells left\n`)
  return left.length === 0 ? 0 : MORE_LEFT
}

process.exitCode = await main()
