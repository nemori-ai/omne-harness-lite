import { describe, expect, it } from 'vitest'
import type { Bound, Json, OperationSpec } from '@omne-harness/drb-contract'
import { ASKER, INSTANCE, ROLE, ROOT, member, workspaceWorld } from './world.ts'

const AT = '2026-12-02T09:00:00.000Z'
const LATER = '2026-12-02T09:00:01.000Z'
const FROM_SHAPE = 'from is {member, path}: a member of this DRB and a file under it'

/** The operations a member offers, with the clock the kind stamps a version by. */
async function operationsOf(scope: Json, now: () => string = () => AT) {
  const offered = await workspaceWorld({ now }).kind.operations(member(scope), ROLE, ASKER)
  if (offered.state !== 'supported') throw new Error(offered.reason)
  return offered.value
}
const named = (specs: readonly OperationSpec[], name: string) => {
  const spec = specs.find(each => each.name === name)
  if (spec === undefined) throw new Error(`no operation ${name}`)
  return spec
}
const bound = (answer: Bound) => {
  if (!answer.ok) throw new Error(JSON.stringify(answer))
  return answer
}

/** A file tool for the test: `write` in mode create never overwrites, in mode replace it does. */
function files() {
  const kept = new Map<string, string>()
  return {
    kept,
    write(args: Json): 'done' | 'conflict' {
      const { path, text, mode } = args as { path: string; text: string; mode: string }
      if (mode === 'create' && kept.has(path)) return 'conflict'
      kept.set(path, text)
      return 'done'
    },
  }
}

describe('a member that only keeps: what it can do', () => {
  it('finds, lists, reads, keeps and lists versions, and has no way to create or change a file', async () => {
    const keeps = await operationsOf({ instance: INSTANCE, directory: 'products', keeps: true })
    expect(keeps.map(each => each.name)).toEqual(['find', 'list', 'read', 'keep', 'versions'])
    const plain = await operationsOf({ instance: INSTANCE, directory: 'drafts' })
    expect(plain.map(each => each.name)).toEqual([
      'find',
      'list',
      'read',
      'create',
      'replace',
      'keep',
      'versions',
    ])
    expect(keeps.every(each => each.target.tool === 'Files')).toBe(true)
  })

  it('refuses a scope whose keeps is anything but true', async () => {
    const world = workspaceWorld()
    for (const keeps of [false, 'yes', 1, null])
      expect(
        await world.kind.resolve(member({ instance: INSTANCE, keeps } as Json), ASKER),
      ).toEqual({ state: 'not-found' })
  })
})

describe('keeping a version', () => {
  it('writes a new file named by the name with the time before its extension, and never replaces', async () => {
    const keep = named(await operationsOf({ instance: INSTANCE, directory: 'products' }), 'keep')
    const cases: readonly (readonly [Json, string])[] = [
      [{ name: 'poster.md', text: 'v1' }, `${ROOT}/products/poster-20261202T090000Z.md`],
      [{ name: 'poster', text: 'v1' }, `${ROOT}/products/poster-20261202T090000Z`],
      [
        { name: 'a.b/poster.tar.gz', text: 'v1' },
        `${ROOT}/products/a.b/poster.tar-20261202T090000Z.gz`,
      ],
      [{ name: '.env', text: 'v1' }, `${ROOT}/products/.env-20261202T090000Z`],
      [
        { name: 'poster.md', text: 'v1', at: '2026-01-05T07:08:09.123Z' },
        `${ROOT}/products/poster-20260105T070809Z.md`,
      ],
    ]
    for (const [input, path] of cases) {
      const answer = bound(keep.bind(input, undefined))
      expect(answer.arguments).toEqual({ path, text: 'v1', mode: 'create', parents: true })
    }
    expect(keep.target).toEqual({ tool: 'Files', command: 'write' })
  })

  it('names the same request for the same name, time and content, and another for anything else', async () => {
    const keep = named(await operationsOf({ instance: INSTANCE, directory: 'products' }), 'keep')
    const request = (input: Json) => bound(keep.bind(input, undefined)).request
    const one = request({ name: 'poster.md', text: 'v1' })
    expect(one).toMatch(/^keep:[0-9a-f]{64}$/u)
    expect(request({ name: 'poster.md', text: 'v1', at: AT })).toBe(one)
    const others = [
      request({ name: 'poster.md', text: 'v2' }),
      request({ name: 'other.md', text: 'v1' }),
      request({ name: 'poster.md', text: 'v1', at: LATER }),
    ]
    expect(new Set([one, ...others]).size).toBe(4)
  })

  it('refuses a name that leaves the member, an input that gives no content or two, and a time that is none', async () => {
    const keep = named(await operationsOf({ instance: INSTANCE, directory: 'products' }), 'keep')
    const from = { member: 'drafts', path: 'poster.md' }
    const refused = (input: Json) => {
      const answer = keep.bind(input, undefined)
      return answer.ok ? answer.ok : answer.reason
    }
    expect([
      refused({ name: '../poster.md', text: 'x' }),
      refused({ name: 'poster.md' }),
      refused({ name: 'poster.md', text: 'x', from }),
      refused({ name: 'poster.md', text: 'x', at: 'yesterday' }),
      refused({ text: 'x' }),
      refused({ name: 'poster.md', text: 'x', mode: 'replace' }),
      refused({ name: 'poster.md', from: { member: 'drafts' } }),
      refused({ name: 'poster.md', from: { member: 'drafts', path: 5 } }),
      refused({ name: 'poster.md', from: { member: 5, path: 'poster.md' } }),
      refused({ name: 'poster.md', from: { ...from, at: AT } }),
      refused({ name: 'poster.md', from: 'drafts/poster.md' }),
      refused({ name: 'poster.md', text: 5 }),
      refused({ name: 'poster.md', text: 'x', mode: 'replace', force: true }),
      refused('poster.md'),
      refused({ name: '../poster.md', from }),
      ...[`x${AT}`, `${AT}x`, '2026-12-02 09:00:00Z', 5, [AT]].map(at =>
        refused({ name: 'poster.md', text: 'x', at }),
      ),
    ]).toEqual([
      'path leaves this member by ..',
      'keep needs text, or from: a file of another member of this DRB',
      'keep takes text or from, not both',
      'at is an instant, as 2026-12-02T09:00:00.000Z',
      'keep needs name',
      'keep has no field mode',
      ...Array.from({ length: 5 }, () => FROM_SHAPE),
      'text is text',
      'keep has no field mode, force',
      'the input is an object of named fields',
      'path leaves this member by ..',
      ...Array.from({ length: 5 }, () => 'at is an instant, as 2026-12-02T09:00:00.000Z'),
    ])
  })

  it('takes a time to the second or to the millisecond, and stamps the file to the second', async () => {
    const keep = named(await operationsOf({ instance: INSTANCE, directory: 'products' }), 'keep')
    const pathOf = (at: string) =>
      (
        bound(keep.bind({ name: 'poster.md', text: 'x', at }, undefined)).arguments as {
          path: string
        }
      ).path
    expect(['2026-12-02T09:00:00Z', '2026-12-02T09:00:00.5Z', AT].map(pathOf)).toEqual(
      Array.from({ length: 3 }, () => `${ROOT}/products/poster-20261202T090000Z.md`),
    )
  })

  it('tells its parameters as they are bound: name, then text or from, and the time', async () => {
    const specs = await operationsOf({ instance: INSTANCE, directory: 'products' })
    const name = {
      type: 'string',
      description: 'The name of what is kept, relative to this member: poster.md, or a/poster.md.',
    }
    expect(named(specs, 'keep').parameters).toEqual({
      type: 'object',
      properties: {
        name,
        text: { type: 'string' },
        from: {
          type: 'object',
          properties: { member: { type: 'string' }, path: { type: 'string' } },
          required: ['member', 'path'],
          additionalProperties: false,
        },
        at: { type: 'string', description: 'The instant this version is of. Left out: now.' },
      },
      required: ['name'],
      additionalProperties: false,
    })
    expect(named(specs, 'versions').parameters).toEqual({
      type: 'object',
      properties: {
        name,
        after: { type: 'string' },
        limit: { type: 'integer', minimum: 1 },
      },
      required: ['name'],
      additionalProperties: false,
    })
    expect(named(specs, 'keep').summary).toBe(
      'Keep one version: a new file named by name with the time before its extension; nothing kept is replaced. Give text, or from {member, path} to take a file of another member of this DRB.',
    )
  })

  it('takes the content from a file of another member: that member is read first, and only a whole file is kept', async () => {
    const keep = named(await operationsOf({ instance: INSTANCE, directory: 'products' }), 'keep')
    const input = { name: 'poster.md', from: { member: 'drafts', path: 'a/poster.md' } }
    expect(keep.source?.(input)).toEqual({
      member: 'drafts',
      operation: 'read',
      input: { path: 'a/poster.md' },
    })
    expect(keep.bind(input, undefined, { text: 'from the draft', eof: true })).toEqual(
      keep.bind({ name: 'poster.md', text: 'from the draft' }, undefined),
    )
    expect([
      keep.bind(input, undefined, { text: 'half', eof: false }),
      keep.bind(input, undefined, { hits: [] }),
      keep.bind(input, undefined, null),
      keep.bind(input, undefined),
    ]).toEqual([
      {
        ok: false,
        reason:
          'the file is longer than one read gives, so it cannot be kept whole from here; read it in parts and keep with text',
      },
      { ok: false, reason: 'the member read gave no text' },
      { ok: false, reason: 'the member read gave no text' },
      { ok: false, reason: 'the file from is taken of has not been read' },
    ])
  })

  it('waits on no read when it is given text, and on none for an input it would refuse anyway', async () => {
    const keep = named(await operationsOf({ instance: INSTANCE, directory: 'products' }), 'keep')
    const from = { member: 'drafts', path: 'poster.md' }
    expect([
      keep.source?.({ name: 'poster.md', text: 'x' }),
      keep.source?.({ name: '../poster.md', from }),
      keep.source?.({ name: 'poster.md', from, at: 'yesterday' }),
      keep.source?.({ name: 'poster.md', from: { member: 'drafts' } }),
      keep.source?.(null),
    ]).toEqual([null, null, null, null, null])
    const others = await operationsOf({ instance: INSTANCE, directory: 'products' })
    expect(others.filter(each => each.source !== undefined).map(each => each.name)).toEqual([
      'keep',
    ])
  })
})

describe('listing the versions of a name', () => {
  it('finds the files named by it with a time, in its own directory only', async () => {
    const specs = await operationsOf({ instance: INSTANCE, directory: 'products' })
    const versions = named(specs, 'versions')
    expect(bound(versions.bind({ name: 'a/poster.md' }, undefined)).arguments).toEqual({
      path: `${ROOT}/products/a`,
      pattern: 'poster-*',
      match: 'name',
    })
    expect(bound(versions.bind({ name: 'poster.md' }, undefined)).arguments).toEqual({
      path: `${ROOT}/products`,
      pattern: 'poster-*',
      match: 'name',
    })
    expect(versions.target).toEqual({ tool: 'Files', command: 'find' })
    expect(versions.summary).toContain('next tells when more is left')
  })

  it('looks for the same stem a version is named by, pages as find does, and refuses what it cannot bind', async () => {
    const specs = await operationsOf({ instance: INSTANCE, directory: 'products' })
    const versions = named(specs, 'versions')
    const keep = named(specs, 'keep')
    for (const name of ['.env', 'a.b/notes', 'a/.env', 'poster.final.md', '[a]*{b}?\\c.md']) {
      const kept = bound(keep.bind({ name, text: 'x', at: AT }, undefined)).arguments
      const sought = bound(versions.bind({ name }, undefined)).arguments
      const { path } = kept as { path: string }
      const { path: directory, pattern } = sought as { path: string; pattern: string }
      const literal = pattern.replace(/\*$/u, '').replaceAll(/\\(.)/gu, '$1')
      expect(path.startsWith(`${directory}/${literal}20261202T090000Z`), name).toBe(true)
    }
    expect(
      bound(versions.bind({ name: 'poster.md', after: '0:poster-1.md', limit: 5 }, undefined))
        .arguments,
    ).toEqual({
      path: `${ROOT}/products`,
      pattern: 'poster-*',
      match: 'name',
      after: '0:poster-1.md',
      limit: 5,
    })
    expect([
      versions.bind(null, undefined),
      versions.bind({ name: 'poster.md', pattern: 'x' }, undefined),
      versions.bind({ after: 'a' }, undefined),
      versions.bind({ name: '../poster.md' }, undefined),
    ]).toEqual([
      { ok: false, reason: 'the input is an object of named fields' },
      { ok: false, reason: 'versions has no field pattern' },
      { ok: false, reason: 'versions needs name' },
      { ok: false, reason: 'path leaves this member by ..' },
    ])
  })
})

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0
    return state / 2 ** 32
  }
}

describe('whatever is done through a member that only keeps, what was kept is not changed', () => {
  const OPS = ['keep', 'keep', 'keep', 'create', 'replace', 'read', 'find', 'versions']
  const NAMES = ['poster.md', 'notes.md', 'a/poster.md']
  const TEXTS = ['v1', 'v2', 'v3']

  it('over random sequences of every operation name, kept files keep their content; the same name and time conflicts, never replaces', async () => {
    let now = AT
    const specs = await operationsOf(
      { instance: INSTANCE, directory: 'products', keeps: true },
      () => now,
    )
    const next = random(0x51ce)
    const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)]!
    const seen = { runs: new Set<string>(), conflicts: 0, kept: 0, absent: 0 }
    for (let run = 0; run < 600; run += 1) {
      const disk = files()
      const first = new Map<string, string>()
      const steps = Array.from({ length: 1 + Math.floor(next() * 12) }, () => ({
        op: pick(OPS),
        name: pick(NAMES),
        text: pick(TEXTS),
        tick: Math.floor(next() * 4),
      }))
      seen.runs.add(JSON.stringify(steps))
      for (const each of steps) {
        now = `2026-12-02T09:00:0${String(each.tick)}.000Z`
        const spec = specs.find(one => one.name === each.op)
        if (spec === undefined) {
          seen.absent += 1
          continue
        }
        const input =
          each.op === 'keep'
            ? { name: each.name, text: each.text }
            : each.op === 'versions'
              ? { name: each.name }
              : { path: each.name, pattern: 'x', match: 'name' }
        const answer = spec.bind(each.op === 'read' ? { path: each.name } : input, undefined)
        if (!answer.ok || spec.target.command !== 'write') continue
        const { path } = answer.arguments as { path: string }
        if (disk.write(answer.arguments) === 'conflict') seen.conflicts += 1
        else {
          seen.kept += 1
          first.set(path, each.text)
        }
        for (const [kept, text] of first) expect(disk.kept.get(kept)).toBe(text)
      }
    }
    console.info(
      `keep: ${String(seen.runs.size)} distinct runs, ${String(seen.kept)} kept, ${String(seen.conflicts)} conflicts, ${String(seen.absent)} asked of operations it does not have`,
    )
    expect(seen.runs.size).toBeGreaterThan(500)
    expect(seen.conflicts).toBeGreaterThan(100)
    expect(seen.absent).toBeGreaterThan(100)
  })
})
