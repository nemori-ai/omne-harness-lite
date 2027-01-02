// What the daemon does with one child it starts: the arguments it gives, and how it sorts what the child writes.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { profilingArgs, startChild, stopChild, type ChildSetting } from '../src/daemon-children.ts'
import { Children } from '../src/daemon-supervision.ts'
import type { S0Record } from '../src/run.ts'
import type { ChildName } from '../src/workers.ts'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'daemon-children-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** A stand-in for `serve`: says what it was started with, then does what its state root names. */
const STAND_IN = `
const args = process.argv.slice(2)
const act = args[args.indexOf('--state-root') + 1]
const say = record => process.stdout.write(JSON.stringify(record) + '\\n')
say({ kind: 'argv', args })
if (act === 'leaves') process.exit(3)
if (act === 'telemetry') process.stdout.write('{"kind":"telemetry","level":"info","signal":"log"}\\n')
process.stdout.write('not a record\\n')
process.stderr.write('a word on stderr\\n')
process.send({ announce: 'routes', routes: [] })
process.on('message', said => {
  if (said.control === 'ping') process.send({ control: 'pong', working: ['t/ses_1'] })
  if (said.control === 'stop') ends()
})
process.once('disconnect', () => process.exit(0))
const ends = () => {
  if (act === 'stays' || act === 'late-stays') return
  say({ kind: 'shutdown-result', overall: act === 'unfinished' ? 'incomplete' : 'settled' })
  process.exit(0)
}
process.on('SIGTERM', () => { if (!args.includes('storage')) ends() })
setTimeout(() => say({ kind: 'startup-result', accepting: act !== 'refuses' }), act.startsWith('late') ? 3000 : 0)
if (act === 'late-heard') setInterval(() => process.send({ control: 'starting' }), 100)
setInterval(() => undefined, 1000)
`
const script = join(dir, 'stand-in.mjs')
writeFileSync(script, STAND_IN)

let entry: string | undefined
beforeEach(() => {
  entry = process.argv[1]
  process.argv[1] = script
})
afterEach(() => {
  if (entry === undefined) process.argv.length = 1
  else process.argv[1] = entry
})

function heard(stateRoot: string, operator?: string) {
  const forwarded: S0Record[] = []
  const stderr: string[] = []
  const announced: unknown[] = []
  const alive: ChildName[] = []
  const beats: unknown[] = []
  const setting: ChildSetting = {
    stateRoot,
    readinessTimeoutMs: 1234,
    shutdownDeadlineMs: 567,
    files: { distribution: '/d.json', ...(operator === undefined ? {} : { operator }) },
    forward: record => forwarded.push(record),
    stderr: line => stderr.push(line),
    announce: (from, message) => announced.push([from, message]),
    onAlive: from => alive.push(from),
    onBeat: (from, said) => beats.push([from, said]),
  }
  return { setting, forwarded, stderr, announced, alive, beats }
}

const until = async (done: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 400 && !done(); tries += 1)
    await new Promise(resolve => setTimeout(resolve, 5))
  if (!done()) throw new Error('the stand-in child never got there')
}

const worker: ChildName = { role: 'worker', slot: 2 }

describe('one child of the daemon', () => {
  it('starts it as its role and slot with the files and limits of the assembly, and waits until it accepts', async () => {
    const h = heard('serves', '/o.json')
    const { child, ready } = startChild(worker, h.setting)
    expect(await ready).toBe(true)
    expect(child).toMatchObject({ role: 'worker', slot: 2 })
    expect(child.pid).toBeGreaterThan(0)
    const argv = h.forwarded.find(each => (each['record'] as S0Record | undefined)?.kind === 'argv')
    expect(argv).toEqual({
      kind: 'child-record',
      role: 'worker',
      slot: 2,
      record: {
        kind: 'argv',
        args: (
          'serve --role worker --slot 2 --state-root serves --distribution /d.json ' +
          '--operator /o.json --readiness-timeout-ms 1234 --shutdown-deadline-ms 567'
        ).split(' '),
      },
    })
    expect(await stopChild(child, 2000)).toEqual({
      overall: 'settled',
      report: { kind: 'shutdown-result', overall: 'settled' },
    })
  })

  it('says a child that reported it did not finish its stop did not, and hands on its report', async () => {
    const { child, ready } = startChild({ role: 'worker', slot: 1 }, heard('unfinished').setting)
    await ready
    expect(await stopChild(child, 2000)).toEqual({
      overall: 'incomplete',
      report: { kind: 'shutdown-result', overall: 'incomplete' },
    })
  })

  it('names no slot and no operator file for a child that has none', async () => {
    const h = heard('serves')
    const { child, ready } = startChild({ role: 'storage' }, h.setting)
    await ready
    const argv = h.forwarded.find(each => (each['record'] as S0Record | undefined)?.kind === 'argv')
    expect(argv).toMatchObject({
      role: 'storage',
      slot: null,
      record: {
        args: (
          'serve --role storage --state-root serves --distribution /d.json ' +
          '--readiness-timeout-ms 1234 --shutdown-deadline-ms 567'
        ).split(' '),
      },
    })
    await stopChild(child, 2000)
  })

  it('keeps the start and the shutdown to itself, passes on the rest, and tells of a line that is no record', async () => {
    const h = heard('serves')
    const { child, ready } = startChild(worker, h.setting)
    await ready
    await until(() => h.announced.length > 0 && h.stderr.length >= 2)
    expect(h.forwarded.map(each => (each['record'] as S0Record).kind)).toEqual(['argv'])
    expect(h.stderr).toEqual([
      'daemon: worker 2 wrote a line that is not a record',
      'worker 2: a word on stderr',
    ])
    expect(h.announced).toEqual([[worker, { announce: 'routes', routes: [] }]])
    // What is no object says nothing: handed in here, so a listener that throws fails this line.
    for (const said of ['a bare word', null, 7])
      expect(() => child.process.emit('message', said, undefined)).not.toThrow()
    expect(h.announced).toHaveLength(1)
    child.process.send({ control: 'ping' })
    await until(() => h.beats.length >= 1)
    // Alive at the start, and at each record (argv, startup-result), the announcement and the answer to the ping.
    expect(h.alive).toEqual([worker, worker, worker, worker, worker])
    expect(h.beats).toEqual([[worker, { control: 'pong', working: ['t/ses_1'] }]])
    await stopChild(child, 2000)
    expect(h.forwarded.map(each => (each['record'] as S0Record).kind)).toEqual(['argv'])
  })

  it('is not ready when the child says it does not accept, or leaves before it says anything', async () => {
    const refusing = startChild(worker, heard('refuses').setting)
    await new Promise(resolve => setTimeout(resolve, 300))
    const state = await Promise.race([refusing.ready, Promise.resolve('still waiting')])
    expect(state).toBe('still waiting')
    await stopChild(refusing.child, 2000)
    expect(await refusing.ready).toBe(false)
    const leaving = startChild(worker, heard('leaves').setting)
    expect(await leaving.ready).toBe(false)
    expect(await leaving.child.shutdown).toBeUndefined()
  })

  it('kills a child that does not leave by the deadline, and reports it as incomplete', async () => {
    const { child, ready } = startChild(worker, heard('stays').setting)
    await ready
    expect(await stopChild(child, 100)).toEqual({ overall: 'incomplete' })
    expect(child.process.signalCode).toBe('SIGKILL')
  })

  it('forwards optional drain, root-disposal and dependency deadlines when given', async () => {
    const h = heard('serves')
    const { child, ready } = startChild(worker, {
      ...h.setting,
      drainDeadlineMs: 111,
      rootDisposalDeadlineMs: 222,
      dependencyDeadlineMs: 333,
    })
    expect(await ready).toBe(true)
    const argv = h.forwarded.find(each => (each['record'] as S0Record | undefined)?.kind === 'argv')
    expect((argv?.['record'] as { args?: string[] } | undefined)?.args).toEqual(
      (
        'serve --role worker --slot 2 --state-root serves --distribution /d.json ' +
        '--readiness-timeout-ms 1234 --shutdown-deadline-ms 567 ' +
        '--drain-deadline-ms 111 --root-disposal-deadline-ms 222 --dependency-deadline-ms 333'
      ).split(' '),
    )
    await stopChild(child, 2000)
  })

  it('does not signal a child that has already left by exit code or signal', async () => {
    for (const ended of [
      { exitCode: 3, signalCode: null },
      { exitCode: null, signalCode: 'SIGKILL' as const },
    ]) {
      let killed = 0
      const child = {
        role: 'worker' as const,
        slot: 1,
        pid: 1,
        process: {
          ...ended,
          kill: () => {
            killed += 1
            return true
          },
        },
        exited: Promise.resolve(),
        shutdown: Promise.resolve(undefined),
      }
      expect(await stopChild(child as never, 100)).toEqual({ overall: 'incomplete' })
      expect(killed).toBe(0)
    }
  })

  it.each([
    ['while it is waited for', false],
    ['before it was told to stop', true],
  ])('has only the shorter time once the stop is asked for again: %s', async (_, before) => {
    const killed: string[] = []
    const exited = Promise.withResolvers<void>()
    const child = {
      role: 'worker' as const,
      slot: 1,
      pid: 1,
      process: {
        exitCode: null,
        signalCode: null,
        kill: (signal: string) => {
          killed.push(signal)
          if (signal === 'SIGKILL') exited.resolve()
          return true
        },
      },
      exited: exited.promise,
      shutdown: Promise.resolve(undefined),
    }
    const again = new AbortController()
    if (before) again.abort()
    const stopping = stopChild(child as never, 600_000, { stopNow: again.signal, limitMs: 20 })
    again.abort()
    expect(await stopping).toEqual({ overall: 'incomplete' })
    expect(killed).toEqual(['SIGTERM', 'SIGKILL'])
  })

  it('asks one that just died to stop without an error: its end is not known yet, and the channel stands open', async () => {
    const { child, ready } = startChild({ role: 'storage' }, heard('serves').setting)
    await ready
    const errors: string[] = []
    child.process.on('error', error => errors.push(error.message))
    child.process.kill('SIGKILL')
    // Nothing is read while this thread waits, so the exit comes only after the stop was said.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
    expect([child.process.connected, child.process.signalCode]).toEqual([true, null])
    expect(await stopChild(child, 2000)).toEqual({ overall: 'incomplete' })
    await new Promise(resolve => setImmediate(resolve))
    expect(errors).toEqual([])
  })

  it('cannot start a child without an entry script', () => {
    process.argv.length = 1
    expect(() => startChild(worker, heard('serves').setting)).toThrow(
      'daemon: no entry script to start children with',
    )
  })

  it('forwards --cpu-prof flags to its children and leaves other exec arguments alone', () => {
    expect(
      profilingArgs([
        '--max-old-space-size=4096',
        '--cpu-prof',
        '--cpu-prof-dir',
        '/out/profiles',
        '--cpu-prof-interval=4000',
        '--cpu-prof-name',
        'worker.cpuprofile',
      ]),
    ).toEqual([
      '--cpu-prof',
      '--cpu-prof-dir',
      '/out/profiles',
      '--cpu-prof-interval=4000',
      '--cpu-prof-name',
      'worker.cpuprofile',
    ])
    expect(profilingArgs(['--inspect=0'])).toEqual([])
  })

  it('forwards a trusted telemetry line raw without parsing it', async () => {
    const h = heard('telemetry')
    const lines: string[] = []
    const parse = vi.spyOn(JSON, 'parse')
    try {
      const { child, ready } = startChild(worker, {
        ...h.setting,
        forwardLine: line => lines.push(line),
      })
      expect(await ready).toBe(true)
      await until(() => lines.some(line => line.includes('"kind":"telemetry"')))
      expect(parse.mock.calls.some(call => String(call[0]).includes('"kind":"telemetry"'))).toBe(
        false,
      )
      expect(lines.some(line => line.includes('"kind":"telemetry"'))).toBe(true)
      await stopChild(child, 2000)
    } finally {
      parse.mockRestore()
    }
  })
})

describe('a child started again that does not say it accepts in time (C22 of #2381)', () => {
  // The deadline leaves a busy machine room to boot node and run the stand-in, whose SIGTERM handler is only there
  // once it runs: a shorter one stops a child that cannot yet ignore the signal, and it falls to SIGTERM, not SIGKILL.
  const late = (stateRoot: string) => ({
    ...heard(stateRoot).setting,
    readinessTimeoutMs: 1500,
    shutdownDeadlineMs: 300,
  })

  it('is asked to stop past the deadline and has left when the start answers, so the restart rule sees it fall', async () => {
    const children = new Children(late('late'))
    expect(await children.start(worker)).toBeUndefined()
    const fallen = children.of(worker)
    expect(fallen).toBeDefined()
    expect([fallen?.process.exitCode, fallen?.process.signalCode]).not.toEqual([null, null])
    expect(await children.fallen()).toBe(fallen)
  })

  it('is killed when it does not leave within the grace', async () => {
    const children = new Children(late('late-stays'))
    expect(await children.start(worker)).toBeUndefined()
    expect(children.of(worker)?.process.signalCode).toBe('SIGKILL')
  })

  it('keeps one that takes longer than the deadline while it goes on saying it is starting', async () => {
    const children = new Children(late('late-heard'))
    const started = await children.start(worker)
    expect(started?.process.exitCode).toBeNull()
    if (started !== undefined) await stopChild(started, 2000)
  })

  it('keeps one that accepts in time', async () => {
    const children = new Children(late('serves'))
    const started = await children.start(worker)
    expect(started?.process.exitCode).toBeNull()
    expect(started?.process.signalCode).toBeNull()
    if (started !== undefined) await stopChild(started, 2000)
  })
})
