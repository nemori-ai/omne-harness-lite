// Topic 13: whether a window can be watched live, also while it lies under another one, and what that costs.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import type { Line } from '../../src/log.ts'
import { liveRow } from '../../src/live.ts'
import type { Row } from '../../src/rows.ts'
import { now, type Cell, type Run, type Topic } from './run.ts'
import type { Cover, Host, Scene } from './scenes.ts'

const SECONDS = 8

function tick(scene: Scene, on: boolean): void {
  const { log, lines } = {
    log: scene.subject.window.log,
    lines: scene.subject.window.lines().length,
  }
  writeFileSync(`${log}.order`, JSON.stringify({ n: lines, tick: on }))
  process.kill(scene.subject.pid, 'SIGUSR2')
}

/** What the system's own programs have used so far: they take the pictures, whoever asked for them only gets them. */
function systemMs(): number {
  const list = execFileSync('/bin/ps', ['-axo', 'time=,comm='], { encoding: 'utf8' })
  const times = list
    .split('\n')
    .filter(line => /\/(WindowServer|replayd)$/.test(line))
    .map(line => line.trim().split(/\s/)[0]!.split(':').map(Number))
  return times.reduce((all, one) => all + one.reduce((sum, part) => sum * 60 + part, 0) * 1000, 0)
}

async function watched(run: Run, scene: Scene, keepsChanging: boolean, count: number) {
  const rows: Row[] = []
  const [x, y] = scene.places['ticks']!
  for (let at = 0; at < count; at += 1) {
    if (keepsChanging) tick(scene, true)
    await run.pause(500)
    const before = systemMs()
    const quietFrom = now()
    await run.pause(3000)
    const without = (systemMs() - before) / (now() - quietFrom)
    const already = scene.subject.window.lines().length
    const begun = { ms: systemMs(), at: now() }
    const hand = run.stage.hand('stream', { window: scene.window, x, y, seconds: SECONDS })
    const seen = await run.until(hand.done())
    const system = (systemMs() - begun.ms) / (now() - begun.at) - without
    if (keepsChanging) tick(scene, false)
    await run.pause(200)
    const ticks: readonly Line[] = scene.subject.window
      .lines()
      .slice(already)
      .filter(line => line.kind === 'tick')
    rows.push(liveRow({ at, keepsChanging, seen, ticks, system }))
  }
  return rows
}

const cell = (host: Host, cover: Cover, keepsChanging: boolean): Cell => ({
  name: `${host}, ${cover}: ${keepsChanging ? 'changes sixty times a second' : 'at rest'}`,
  setting: { host, cover, typing: 'none' },
  run: (run, scene, count) => watched(run, scene, keepsChanging, count),
})

export const stream: Topic = {
  about: 'a window watched live: how many pictures, how old they are, and what they cost',
  each: 3,
  cells: (['native', 'web'] as const).flatMap(host =>
    (['none', 'full'] as const).flatMap(cover => [
      cell(host, cover, true),
      cell(host, cover, false),
    ]),
  ),
}
