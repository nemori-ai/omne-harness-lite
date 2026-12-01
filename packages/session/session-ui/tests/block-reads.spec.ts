import { describe, expect, it } from 'vitest'
import {
  BlockReads,
  diagnosticsReads,
  type BlockRead,
  type BlockReadsSource,
  type ReadsPoint,
  type RunReads,
} from '../src/model/block-reads.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const settled = () => new Promise(resolve => setTimeout(resolve, 0))
const at = (revision: string | null, run: string | null = null): ReadsPoint => ({ revision, run })
const ran = (
  run: string,
  position: number,
  reads: readonly (readonly [string, BlockRead])[] = [],
  more: Partial<RunReads> = {},
): RunReads => ({ run, position: BigInt(position), open: false, said: null, reads, ...more })
const BLOCK: readonly [string, string] = ['msg_1', 'blk_1']
const KEY = 'msg_1\nblk_1'

/** A source answering from a list, one answer per question, and remembering what it was asked. */
function sourceOf(answers: (readonly RunReads[] | null)[]) {
  const asked: (string | null)[] = []
  const source: BlockReadsSource = {
    runsOf: async (_tenant, session, run) => {
      asked.push(run === null ? `${session}:all` : `${session}:${run}`)
      return answers.length === 0 ? null : (answers.shift() ?? null)
    },
  }
  return { source, asked }
}

describe('the reads of the blocks of a session', () => {
  it('reads every run the first time, once per log position, and knows nothing before a source is handed over', async () => {
    const reads = new BlockReads()
    reads.want(TENANT, 'ses_a', at('7'))
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBeUndefined()
    const { source, asked } = sourceOf([[ran('r1', 1, [[KEY, 'transcript']])]])
    let told = 0
    reads.subscribe(() => (told += 1))
    reads.attach(source)
    reads.want(TENANT, 'ses_a', at('7'))
    reads.want(TENANT, 'ses_a', at('7'))
    await settled()
    expect(asked).toEqual(['ses_a:all'])
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('transcript')
    reads.want(TENANT, 'ses_a', at('7'))
    await settled()
    expect(asked).toHaveLength(1)
    expect(told).toBeGreaterThanOrEqual(2)
  })

  it('lets the run that started later stand for a block, in whatever order the runs come', async () => {
    const reads = new BlockReads()
    const { source } = sourceOf([
      [
        ran('r30', 30, [[KEY, 'fitted']]),
        ran('r20', 20, [[KEY, 'original']]),
        ran('r9', 9, [[KEY, 'derived']]),
        ran('r10', 10, [[KEY, 'transcript']]),
      ],
    ])
    reads.attach(source)
    reads.want(TENANT, 'ses_a', at('1'))
    await settled()
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('fitted')
  })

  it('after the first read, reads only the latest run while it is open and the run the page names when new; an ended run is not read again', async () => {
    const reads = new BlockReads()
    const { source, asked } = sourceOf([
      [ran('r1', 1, [[KEY, 'original']]), ran('r2', 2, [[KEY, 'fitted']], { open: true })],
      [ran('r2', 2, [[KEY, 'derived']], { open: true })],
      [ran('r2', 2, [[KEY, 'derived']])],
      [ran('r3', 3, [[KEY, 'transcript']], { open: true })],
    ])
    reads.attach(source)
    reads.want(TENANT, 'ses_a', at('1', 'r2'))
    await settled()
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('fitted')
    reads.want(TENANT, 'ses_a', at('2', 'r2'))
    await settled()
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('derived')
    reads.want(TENANT, 'ses_a', at('2', 'r2'))
    await settled()
    reads.want(TENANT, 'ses_a', at('3', null))
    await settled()
    reads.want(TENANT, 'ses_a', at('4', 'r2'))
    await settled()
    reads.want(TENANT, 'ses_a', at('5', 'r3'))
    await settled()
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('transcript')
    expect(asked).toEqual(['ses_a:all', 'ses_a:r2', 'ses_a:r2', 'ses_a:r3'])
  })

  it('reads the latest run once more when the page names a newer one while it was open', async () => {
    const reads = new BlockReads()
    const { source, asked } = sourceOf([
      [ran('r1', 1, [], { open: true })],
      [ran('r1', 1)],
      [ran('r2', 2, [[KEY, 'original']], { open: true })],
    ])
    reads.attach(source)
    reads.want(TENANT, 'ses_a', at('1', 'r1'))
    await settled()
    reads.want(TENANT, 'ses_a', at('2', 'r2'))
    await settled()
    expect(asked).toEqual(['ses_a:all', 'ses_a:r1', 'ses_a:r2'])
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('original')
  })

  it('asks nothing and tells nobody when the log moved but no run may have', async () => {
    const reads = new BlockReads()
    const { source, asked } = sourceOf([[ran('r1', 1, [[KEY, 'original']])]])
    reads.attach(source)
    reads.want(TENANT, 'ses_a', at('1', 'r1'))
    await settled()
    let told = 0
    reads.subscribe(() => (told += 1))
    reads.want(TENANT, 'ses_a', at('2', 'r1'))
    reads.want(TENANT, 'ses_a', at('3', null))
    await settled()
    expect(asked).toEqual(['ses_a:all'])
    expect(told).toBe(0)
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('original')
  })

  it('a session that had no run yet reads the first one when the page names it', async () => {
    const reads = new BlockReads()
    const { source, asked } = sourceOf([[], [ran('r1', 1, [[KEY, 'fitted']], { open: true })]])
    reads.attach(source)
    reads.want(TENANT, 'ses_a', at('1'))
    await settled()
    reads.want(TENANT, 'ses_a', at('2'))
    reads.want(TENANT, 'ses_a', at('3', 'r1'))
    await settled()
    expect(asked).toEqual(['ses_a:all', 'ses_a:r1'])
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('fitted')
  })

  it('takes nothing of a read that could not get every run, and asks for all of them again', async () => {
    const reads = new BlockReads()
    const { source, asked } = sourceOf([
      [ran('r1', 1, [[KEY, 'original']], { open: true })],
      [ran('r1', 1, [[KEY, 'derived']])],
      null,
      [ran('r1', 1, [[KEY, 'derived']])],
      [ran('r2', 2, [[KEY, 'fitted']], { open: true })],
    ])
    reads.attach(source)
    reads.want(TENANT, 'ses_a', at('1', 'r1'))
    await settled()
    reads.want(TENANT, 'ses_a', at('2', 'r2'))
    await settled()
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('original')
    reads.want(TENANT, 'ses_a', at('2', 'r2'))
    await settled()
    expect(asked).toEqual(['ses_a:all', 'ses_a:r1', 'ses_a:r2', 'ses_a:r1', 'ses_a:r2'])
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('fitted')
  })

  it('has one read at a time for a session: where the page went meanwhile is read once, after', async () => {
    const reads = new BlockReads()
    const first = Promise.withResolvers<readonly RunReads[]>()
    const asked: (string | null)[] = []
    reads.attach({
      runsOf: async (_tenant, _session, run) => {
        asked.push(run)
        return asked.length === 1
          ? first.promise
          : [ran('r1', 1, [[KEY, 'derived']], { open: true })]
      },
    })
    reads.want(TENANT, 'ses_a', at('1', 'r1'))
    reads.want(TENANT, 'ses_a', at('2', 'r1'))
    reads.want(TENANT, 'ses_a', at('3', 'r1'))
    reads.want(TENANT, 'ses_a', at('4', 'r1'))
    await settled()
    expect(asked).toEqual([null])
    first.resolve([ran('r1', 1, [[KEY, 'original']], { open: true })])
    await settled()
    await settled()
    expect(asked).toEqual([null, 'r1'])
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('derived')
  })

  it('says the model and effort of a run once: under the first, then where they changed', async () => {
    const reads = new BlockReads()
    const { source } = sourceOf([
      [
        ran('r1', 1, [], { said: 'a/model · high（会话选择）' }),
        ran('r2', 2, [], { said: 'a/model · medium（缺省推理强度）' }),
        ran('r3', 3, [], { said: 'a/model' }),
        ran('r4', 4, [], { said: 'a/model' }),
        ran('r5', 5),
        ran('r6', 6, [], { said: 'a/model' }),
        ran('r8', 8, [], { said: 'a/older' }),
      ],
    ])
    reads.attach(source)
    reads.want(TENANT, 'ses_a', at('1'))
    await settled()
    const said = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r8'].map(run =>
      reads.replyOf(TENANT, 'ses_a', run),
    )
    expect(said).toEqual([
      'a/model · high（会话选择）',
      'a/model · medium（缺省推理强度）',
      'a/model',
      undefined,
      undefined,
      undefined,
      'a/older',
    ])
  })

  it('a source that could not answer leaves what was known and is asked again at the same position; two sessions are asked apart', async () => {
    const reads = new BlockReads()
    const { source, asked } = sourceOf([
      [ran('r1', 1, [[KEY, 'transcript']], { open: true })],
      null,
    ])
    reads.attach(source)
    reads.want(TENANT, 'ses_a', at('1', 'r1'))
    await settled()
    reads.want(TENANT, 'ses_a', at('2', 'r1'))
    await settled()
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('transcript')
    reads.want(TENANT, 'ses_a', at('2', 'r1'))
    reads.want(TENANT, 'ses_b', at('1'))
    await settled()
    expect(asked).toEqual(['ses_a:all', 'ses_a:r1', 'ses_a:r1', 'ses_b:all'])
  })

  it('one source taken away forgets what it told; an answer after that is dropped; a newer source stays', async () => {
    const reads = new BlockReads()
    const late = Promise.withResolvers<readonly RunReads[]>()
    const old = reads.attach({ runsOf: () => late.promise })
    reads.want(TENANT, 'ses_a', at('1'))
    old()
    late.resolve([ran('r1', 1, [[KEY, 'original']])])
    await settled()
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBeUndefined()
    const kept = reads.attach(sourceOf([[ran('r1', 1, [[KEY, 'transcript']])]]).source)
    reads.want(TENANT, 'ses_a', at('1'))
    await settled()
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('transcript')
    reads.attach(sourceOf([[ran('r1', 1, [[KEY, 'fitted']])]]).source)
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBeUndefined()
    kept()
    reads.want(TENANT, 'ses_a', at('1'))
    await settled()
    expect(reads.readOf(TENANT, 'ses_a', ...BLOCK)).toBe('fitted')
  })

  it('a listener taken off hears nothing more', () => {
    const reads = new BlockReads()
    let told = 0
    const off = reads.subscribe(() => (told += 1))
    off()
    reads.attach(sourceOf([]).source)
    expect(told).toBe(0)
  })
})

describe('reads from the session diagnostics', () => {
  const read = (message: string, block: string, how: string) => ({ message, block, read: how })
  const run = (id: string, position: string, ...calls: object[]) => ({
    run: id,
    started: { position },
    terminal: null,
    modelCalls: calls,
  })
  const call = (reads: object[], dispatches: object[] = []) => ({ reads, dispatches })
  const page = (runs: object[], next: string | null) => ({
    outcome: 'succeeded',
    body: { runs, next },
  })

  it('takes every page of the runs, or of the one named, and tells each run apart', async () => {
    const calls: unknown[] = []
    const pages = [
      page([run('r20', '20', call([read('msg_1', 'blk_1', 'original')]))], 'c1'),
      page(
        [
          {
            ...run('r10', '10', call([read('msg_1', 'blk_1', 'transcript')])),
            terminal: { outcome: 'completed' },
          },
        ],
        null,
      ),
    ]
    const client = {
      'read-session-diagnostics': async (body: unknown) => {
        calls.push(body)
        return pages.shift()
      },
    }
    const got = await diagnosticsReads(client as never).runsOf(TENANT, 'ses_a', 'r20')
    expect(got).toEqual([
      ran('r20', 20, [['msg_1\nblk_1', 'original']], { open: true }),
      ran('r10', 10, [['msg_1\nblk_1', 'transcript']]),
    ])
    expect(calls[0]).toMatchObject({
      session: 'ses_a',
      cursor: null,
      run: 'r20',
      pageBytes: '65536',
    })
    expect(calls[1]).toMatchObject({ session: 'ses_a', cursor: 'c1' })
  })

  it('keeps the reads of a run in the order of its calls, positions as numbers, and the line of its last dispatch', async () => {
    const profile = (name: string) => ({ owner: 'model', name, revision: '1', digest: 'd' })
    const client = {
      'read-session-diagnostics': async () =>
        page(
          [
            run(
              'r1',
              '10',
              call([read('msg_1', 'blk_1', 'original')], [{ profile: profile('a/old') }]),
              call(
                [read('msg_1', 'blk_1', 'fitted')],
                [{ profile: profile('a/model'), effort: { value: 'high', basis: 'selection' } }],
              ),
            ),
            run(
              'r2',
              '9',
              call(
                [],
                [{ profile: profile('a/model'), effort: { value: null, basis: 'provider' } }],
              ),
            ),
            run('r3', '11', call([], [{ profile: { kind: 'unknown', reason: 'not-recorded' } }])),
            run('r4', '12'),
          ],
          null,
        ),
    }
    const got = await diagnosticsReads(client as never).runsOf(TENANT, 'ses_a', null)
    expect(got?.map(each => [each.run, each.position, each.said, each.reads])).toEqual([
      [
        'r1',
        10n,
        'a/model · high（会话选择）',
        [
          ['msg_1\nblk_1', 'original'],
          ['msg_1\nblk_1', 'fitted'],
        ],
      ],
      ['r2', 9n, 'a/model', []],
      ['r3', 11n, null, []],
      ['r4', 12n, null, []],
    ])
  })

  it('stops after sixteen pages and gives what it read in them', async () => {
    let asked = 0
    const endless = {
      'read-session-diagnostics': async () => {
        asked += 1
        return page([run(`r${String(asked)}`, String(asked))], `c${String(asked)}`)
      },
    }
    const got = await diagnosticsReads(endless as never).runsOf(TENANT, 'ses_a', null)
    expect(asked).toBe(16)
    expect(got).toHaveLength(16)
  })

  it('a tenant it cannot read is not asked about; a page that does not succeed or a call that throws gives nothing', async () => {
    let asked = 0
    const answering = {
      'read-session-diagnostics': async () => {
        asked += 1
        return page([run('r1', '1')], null)
      },
    }
    expect(
      await diagnosticsReads(answering as never).runsOf('not a tenant', 'ses_a', null),
    ).toBeNull()
    expect(asked).toBe(0)
    const refusing = { 'read-session-diagnostics': async () => ({ outcome: 'invalid', body: {} }) }
    expect(await diagnosticsReads(refusing as never).runsOf(TENANT, 'ses_a', null)).toBeNull()
    const throwing = {
      'read-session-diagnostics': async () => {
        throw new Error('the link dropped')
      },
    }
    expect(await diagnosticsReads(throwing as never).runsOf(TENANT, 'ses_a', 'r1')).toBeNull()
  })
})
