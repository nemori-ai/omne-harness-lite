import { describe, expect, it } from 'vitest'
import { DEPLOY_USAGE, deployLocal, prunable, type DeployIo } from '../tools/deploy-local.ts'

const ROOT = '/install'

/** A machine whose versions command answers from a script, and that records what was asked of it. */
type Answered = Readonly<{ status: number; answer?: Readonly<Record<string, unknown>> }>

function machine(
  shown: Readonly<Record<string, unknown>> = {},
  failing: Readonly<Record<string, Answered>> = {},
) {
  const asked: string[] = []
  const out: string[] = []
  const err: string[] = []
  const removed: string[] = []
  const io: DeployIo = {
    stage: async () => '/staging/run/app',
    versions(bin, args) {
      asked.push(`${bin} ${args.join(' ')}`)
      const [op] = args
      const failed = op === undefined ? undefined : failing[op]
      if (failed !== undefined) return failed
      if (op === 'install')
        return { status: 0, answer: { kind: 'version-installed', version: '0.0.0-abc' } }
      if (op === 'switch')
        return { status: 0, answer: { kind: 'version-switched', version: args[1] } }
      return { status: 0, answer: { kind: 'versions', ...shown } }
    },
    checkoutBin: '/checkout/bin.js',
    remove: async path => void removed.push(path),
    out: line => void out.push(line),
    err: line => void err.push(line),
  }
  return { io, asked, out, err, removed }
}

const SHOWN = {
  pointer: { current: 'b', previous: 'a' },
  versions: [{ version: 'a' }, { version: 'b' }, { version: 'c' }, { version: 'd' }],
}

describe('deploy:local -- server (C605)', () => {
  it('builds a server, installs it with its own versions command and switches to it; the staging goes', async () => {
    const m = machine()
    expect(await deployLocal(['server', '--install-root', ROOT], m.io)).toBe(0)
    expect(m.asked).toEqual([
      `/staging/run/app/dist/bin.js install --from /staging/run/app --label 0.0.0 --install-root ${ROOT}`,
      `/staging/run/app/dist/bin.js switch 0.0.0-abc --install-root ${ROOT}`,
    ])
    expect(m.removed).toEqual(['/staging/run'])
    expect(m.out.map(line => JSON.parse(line).kind)).toEqual([
      'version-installed',
      'version-switched',
    ])
  })

  it('an install that fails ends with its status: nothing is switched, and the staging goes all the same', async () => {
    const m = machine({}, { install: { status: 4 } })
    expect(await deployLocal(['server', '--install-root', ROOT], m.io)).toBe(4)
    expect(m.asked.map(line => line.split(' ')[1])).toEqual(['install'])
    expect(m.removed).toEqual(['/staging/run'])
    expect(m.out).toEqual([])
    const named = machine(
      {},
      { install: { status: 4, answer: { kind: 'version-installed', version: 'x' } } },
    )
    expect(await deployLocal(['server', '--install-root', ROOT], named.io)).toBe(4)
    expect(named.asked.map(line => line.split(' ')[1])).toEqual(['install'])
    const unread = machine({}, { install: { status: 0 } })
    expect(await deployLocal(['server', '--install-root', ROOT], unread.io)).toBe(1)
  })

  it('what reads the install root ends with the status of show; a show that printed nothing readable is 1', async () => {
    const failed = machine({}, { show: { status: 5 } })
    expect(await deployLocal(['server', '--install-root', ROOT, '--list'], failed.io)).toBe(5)
    expect(failed.out).toEqual([])
    const told = machine({}, { show: { status: 5, answer: { kind: 'error' } } })
    expect(await deployLocal(['server', '--install-root', ROOT, '--prune'], told.io)).toBe(5)
    expect(told.removed).toEqual([])
    const unread = machine({}, { show: { status: 0 } })
    expect(await deployLocal(['server', '--install-root', ROOT, '--rollback'], unread.io)).toBe(1)
    expect(unread.asked).toEqual([`/checkout/bin.js show --install-root ${ROOT}`])
  })

  it('takes the line pnpm hands on, separator first', async () => {
    const m = machine()
    expect(await deployLocal(['--', 'server', '--install-root', ROOT, '--no-switch'], m.io)).toBe(0)
    expect(m.asked).toHaveLength(1)
  })

  it('--no-switch only installs', async () => {
    const m = machine()
    expect(await deployLocal(['server', '--install-root', ROOT, '--no-switch'], m.io)).toBe(0)
    expect(m.asked.map(line => line.split(' ')[1])).toEqual(['install'])
  })

  it('--rollback switches back to the version to fall back to; without one it refuses', async () => {
    const m = machine(SHOWN)
    expect(await deployLocal(['server', '--install-root', ROOT, '--rollback'], m.io)).toBe(0)
    expect(m.asked.at(-1)).toBe(`/checkout/bin.js switch a --install-root ${ROOT}`)
    const none = machine({ pointer: { current: 'b', previous: 'b' }, versions: [] })
    expect(await deployLocal(['server', '--install-root', ROOT, '--rollback'], none.io)).toBe(3)
    expect(none.err).toEqual(['deploy:local: there is no version to go back to'])
  })

  it('--list shows the versions; --prune removes all but the one in use and the one to fall back to', async () => {
    const listed = machine(SHOWN)
    expect(await deployLocal(['server', '--install-root', ROOT, '--list'], listed.io)).toBe(0)
    expect(JSON.parse(listed.out[0] ?? '')).toMatchObject(SHOWN)
    const pruned = machine(SHOWN)
    expect(await deployLocal(['server', '--install-root', ROOT, '--prune'], pruned.io)).toBe(0)
    expect(pruned.removed).toEqual([`${ROOT}/versions/c`, `${ROOT}/versions/d`])
    expect(JSON.parse(pruned.out[0] ?? '')).toEqual({
      kind: 'versions-pruned',
      removed: ['c', 'd'],
    })
    expect(prunable({ pointer: null, versions: [{ version: 'x' }] })).toEqual(['x'])
  })

  it('an option the command does not know is refused, not passed over', async () => {
    const m = machine()
    await expect(deployLocal(['server', '--install-root', ROOT, '--force'], m.io)).rejects.toThrow()
    expect(m.asked).toEqual([])
  })

  it.each([
    [['server']],
    [['server', '--install-root', 'relative']],
    [['cli', '--install-root', ROOT]],
    [['server', '--install-root', ROOT, '--list', '--prune']],
  ])('%j is a usage error', async argv => {
    const m = machine()
    expect(await deployLocal(argv, m.io)).toBe(2)
    expect(m.asked).toEqual([])
    expect(m.err).toEqual([DEPLOY_USAGE])
  })
})
