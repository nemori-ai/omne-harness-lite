import { describe, expect, it } from 'vitest'
import { deployLocal, prunable, type DeployIo } from '../tools/deploy-local.ts'

const ROOT = '/install'

/** A machine whose versions command answers from a script, and that records what was asked of it. */
function machine(shown: Readonly<Record<string, unknown>> = {}) {
  const asked: string[] = []
  const out: string[] = []
  const err: string[] = []
  const removed: string[] = []
  const io: DeployIo = {
    stage: async () => '/staging/run/app',
    versions(bin, args) {
      asked.push(`${bin} ${args.join(' ')}`)
      const [op] = args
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
    expect(prunable({ pointer: null, versions: [{ version: 'x' }] })).toEqual(['x'])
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
  })
})
