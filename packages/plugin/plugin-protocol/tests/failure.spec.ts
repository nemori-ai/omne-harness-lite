import { describe, expect, it } from 'vitest'
import {
  FAILURES_KEPT,
  FAILURE_SAYS_LIMIT,
  failureOf,
  failureSays,
  portMisfit,
  recentFailures,
  reportingTo,
  wrapGuest,
  type Failure,
} from '../src/failure.ts'

const one = (says: string): Failure => ({
  member: { point: 'notes.board', key: 'pins', id: '' },
  version: 'sha256:a',
  moment: 'call',
  when: '2026-12-15T00:00:00Z',
  says,
})

it('the newest is first and at most twenty are kept', () => {
  let kept: readonly Failure[] = []
  for (let at = 0; at < 25; at += 1) kept = recentFailures(kept, one(`fault ${String(at)}`))
  expect(kept).toHaveLength(FAILURES_KEPT)
  expect(kept[0]?.says).toBe('fault 24')
  expect(kept.at(-1)?.says).toBe('fault 5')
})

it('reading without adding keeps what is there, still at most twenty', () => {
  const kept = recentFailures([one('a'), one('b')])
  expect(kept.map(each => each.says)).toEqual(['a', 'b'])
})

it('what it says is one line and no longer than the limit', () => {
  expect(failureSays('  two   lines\t\nhere  ')).toBe('two lines here')
  expect(failureSays('a'.repeat(FAILURE_SAYS_LIMIT))).toBe('a'.repeat(FAILURE_SAYS_LIMIT))
  const long = 'x'.repeat(FAILURE_SAYS_LIMIT + 1)
  const said = failureSays(long)
  expect(said).toBe(`${'x'.repeat(FAILURE_SAYS_LIMIT - 1)}…`)
})

it('anything a guest throws becomes one readable line', () => {
  const member = { point: 'notes.board', key: 'pins', id: '' }
  const made = (thrown: unknown) =>
    failureOf(member, 'sha256:a', 'call', '2026-12-15T00:00:00Z', thrown).says
  expect(made(new Error('the feed is down'))).toBe('Error: the feed is down')
  expect(made(new TypeError(''))).toBe('TypeError')
  expect(made('plain words')).toBe('plain words')
  expect(made({ code: 7 })).toBe('{"code":7}')
  const cycle: Record<string, unknown> = {}
  cycle['self'] = cycle
  expect(made(cycle)).toBe('something that cannot be written down')
  expect(made(new Error('x'.repeat(400)))).toHaveLength(FAILURE_SAYS_LIMIT)
})

describe('包一层', () => {
  const member = { point: 'notes.board', key: 'pins', id: 'm1' }
  const made = () => {
    const kept: Failure[] = []
    const call = {
      member,
      version: 'sha256:a',
      now: () => '2026-12-15T00:00:00Z',
      record: (failure: Failure) => kept.push(failure),
    }
    return { kept, call }
  }
  const fits = () => null
  const never = (answered: unknown) => `the value: ${String(answered)}; this place takes text`

  it('答得好就原样交回，不留原因', () => {
    const { kept, call } = made()
    expect(wrapGuest(call, ['render'], fits, (() => 'drawn') as never)()).toBe('drawn')
    expect(kept).toEqual([])
  })

  it('抛出来时留一条原因，位置带到那个字段，调用方得到空', () => {
    const { kept, call } = made()
    const answer = wrapGuest(call, ['render', 'header'], fits, (() => {
      throw new Error('the feed is down')
    }) as never)()
    expect(answer).toBeUndefined()
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({
      member: { id: 'm1/render/header' },
      moment: 'call',
      says: 'Error: the feed is down',
    })
    wrapGuest(call, [], fits, (() => {
      throw new Error('top')
    }) as never)()
    expect(kept[1]).toMatchObject({
      member: { id: 'm1' },
      moment: 'call',
      says: 'Error: top',
    })
  })

  it('答得不合声明时原因记成 return', () => {
    const { kept, call } = made()
    expect(wrapGuest(call, ['render'], never, (() => 7) as never)()).toBeUndefined()
    expect(kept[0]).toMatchObject({ moment: 'return', says: 'the value: 7; this place takes text' })
  })

  it('等得到的答复也照样核：抛出与不合声明各留一条', async () => {
    const { kept, call } = made()
    const thrown = wrapGuest(call, ['render'], fits, (async () => {
      throw new Error('late')
    }) as never)()
    await expect(thrown as Promise<unknown>).resolves.toBeUndefined()
    const wrong = wrapGuest(call, ['render'], never, (async () => 7) as never)()
    await expect(wrong as Promise<unknown>).resolves.toBeUndefined()
    expect(kept.map(each => each.moment)).toEqual(['call', 'return'])
  })
})

describe('口的入参在进出借方之前核', () => {
  const takes = { kind: 'object', fields: { key: { shape: { kind: 'text' } } } } as const

  it('合的放行', () => {
    expect(portMisfit({ takes }, { key: 'a' })).toBeNull()
  })

  it('不合的拦住，说出位置与两边', () => {
    expect(portMisfit({ takes }, { key: 7 })).toEqual({
      at: ['key'],
      given: 'the number 7',
      allows: 'text',
    })
  })

  it('没声明入参的口照旧放行', () => {
    expect(portMisfit({}, { anything: 1 })).toBeNull()
  })

  it('入参写成一句话而不是声明形状的口，当作没声明，照旧放行', () => {
    for (const prose of ['{}', '{ target, controlId }', { fields: {} }])
      expect(portMisfit({ takes: prose as never }, { anything: 1 })).toBeNull()
  })

  it('带凭据的调用被拒时不重复那个值，合时放行', () => {
    expect(portMisfit({ takes, carriesCredential: true }, { key: 'tok-ok' })).toBeNull()
    const found = portMisfit({ takes, carriesCredential: true }, { key: ['tok-live-7'] })
    expect(found?.at).toEqual(['key'])
    expect(found?.allows).toBe('text')
    expect(found?.given).toBe('withheld: this call carries a credential')
    expect(JSON.stringify(found)).not.toContain('tok-live-7')
  })
})

describe('接入层经一个回调把失败交出来', () => {
  it('记下哪一刻、哪一处、一句话，接入层不认识装载方', () => {
    const kept: Failure[] = []
    const told = reportingTo(
      { point: 'notes.board', key: 'pins', id: 'm1' },
      'sha256:a',
      () => '2026-12-15T00:00:00Z',
      failure => kept.push(failure),
    )
    told.failed('port', 'the storage did not answer')
    told.failed('port', 'empty path array', [])
    told.failed('call', '  two   lines\nhere  ', ['save', 'inner'])
    expect(kept[0]).toMatchObject({
      moment: 'port',
      member: { id: 'm1' },
      says: 'the storage did not answer',
    })
    expect(kept[1]).toMatchObject({
      moment: 'port',
      member: { id: 'm1' },
      says: 'empty path array',
    })
    expect(kept[2]).toMatchObject({
      moment: 'call',
      member: { id: 'm1/save/inner' },
      says: 'two lines here',
    })
  })
})
