import { accountCodec, organizationCodec, tenant, tenantCodec } from '@omne-harness/legal-identity'
import type { WorkPort, WorkSnapshot } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { createTalks, IM_SOURCES, imInputSources, type OpensTalk } from '../src/index.ts'

const organization = organizationCodec.parse('org_c0nf0rmance000000000000000')
const account = accountCodec.parse('acc_c0nf0rmance000000000000000')
if (!organization.ok || !account.ok) throw new Error('illegal test tenant')
const text = tenantCodec.encode(tenant(organization.value, account.value))
if (!text.ok) throw new Error('illegal test tenant')
const TENANT = text.value

type Sent = Parameters<WorkPort['send']>[0]
function session() {
  const state = {
    stands: 'running' as 'running' | 'waiting' | 'quiet' | 'frozen' | 'archived',
    kind: 'work' as 'work' | 'none' | 'unavailable',
    answer: 'arrived' as 'arrived' | 'refused' | 'later',
    waits: true as boolean | undefined,
    stops: 'asked' as 'asked' | 'stopped' | 'later',
    run: { kind: 'none' } as Readonly<{
      kind: string
      run?: string
      terminal?: Readonly<{ outcome: string }>
    }>,
    work: { pending: [] as string[], handed: [] as string[], deliveredTail: [] as string[] },
  }
  const opened: Parameters<OpensTalk>[0][] = []
  const let_: string[] = []
  const sent: { request: Sent; made: ReturnType<Sent['input']> }[] = []
  const ended: Parameters<WorkPort['stop']>[0][] = []
  const work: Pick<WorkPort, 'standing' | 'send' | 'stop'> = {
    stop(asked) {
      ended.push(asked)
      return Promise.resolve(state.stops)
    },
    standing: () =>
      Promise.resolve(
        state.kind === 'work'
          ? {
              kind: 'work',
              stands: state.stands,
              work: { ...state.work, run: state.run } as unknown as WorkSnapshot,
            }
          : { kind: state.kind },
      ),
    send(request) {
      if (state.answer !== 'arrived') return Promise.resolve({ kind: state.answer } as never)
      const made = request.input('in-1' as never, null)
      sent.push({ request, made })
      return Promise.resolve({ kind: 'arrived', input: made.input })
    },
  }
  const opens: OpensTalk = asked => {
    opened.push(asked)
    return Promise.resolve('open')
  }
  return {
    state,
    sent,
    ended,
    opened,
    let_,
    talks: createTalks(work, opens, {
      waitsForPerson: () => Promise.resolve(state.waits),
      letsLand: ({ session: of }) => {
        let_.push(of)
        return Promise.resolve('let')
      },
    }),
  }
}
const word = {
  session: 's',
  request: 'im/message/e/1-2',
  text: '周四能给',
  about: 'message',
} as const

describe('what colleagues say in a session', () => {
  it('is a word of the system, never of the person', async () => {
    const { talks, sent } = session()
    expect(await talks.say(TENANT, word)).toBe('sent')
    const [{ request, made } = { request: null, made: null }] = sent
    expect(request?.source).toBe(IM_SOURCES.message)
    expect(made).toMatchObject({
      source: 'im.message',
      message: { role: 'system_reminder', blocks: [{ text: '周四能给' }] },
    })
    for (const { accepts } of imInputSources('im'))
      expect(accepts).toEqual({ subject: 'system', component: 'im', screened: false })
  })

  it.each([
    ['none', 'gone'],
    ['unavailable', 'unknown'],
  ] as const)('of work that is %s: %s', async (kind, answer) => {
    const { talks, state, sent } = session()
    state.kind = kind
    expect(await talks.say(TENANT, word)).toBe(answer)
    expect(sent).toHaveLength(0)
  })

  it('does not go where nobody can work any more, or to a tenant that is none', async () => {
    const { talks, state } = session()
    expect(await talks.say('nobody', word)).toBe('gone')
    state.answer = 'later'
    expect(await talks.say(TENANT, word)).toBe('unknown')
    state.answer = 'refused'
    expect(await talks.say(TENANT, word)).toBe('gone')
    state.stands = 'archived'
    expect(await talks.say(TENANT, word)).toBe('gone')
    expect(await talks.stands(TENANT, 's')).toEqual({ kind: 'read', value: 'archived' })
  })
})

describe('whether the session had read them when it made its call', () => {
  it.each(['pending', 'handed', 'deliveredTail'] as const)('not while they are %s', async where => {
    const { talks, state } = session()
    await talks.say(TENANT, word)
    const read = async () => {
      const answer = await talks.unread(TENANT, 's', [word.request, 'im/notice/e/1-2'])
      return answer.kind === 'read' ? answer.value : answer.kind
    }
    expect(await read()).toBe(false)
    const { sourceRequestIdentities } = await import('@omne-harness/session-contract')
    const legal = tenantCodec.parse(TENANT)
    if (!legal.ok) throw new Error('illegal test tenant')
    const { input } = sourceRequestIdentities({
      tenant: legal.value,
      session: 's' as never,
      source: IM_SOURCES.message,
      request: word.request,
    })
    state.work[where] = [input]
    expect(await read()).toBe(true)
    state.kind = 'unavailable'
    expect(await read()).toBe('unavailable')
  })
})

describe('the conversation that answers in the name of the person', () => {
  it('is the one its request names, whoever computes it and however often it is opened', async () => {
    const { talks, opened } = session()
    const asked = { request: 'im/reply/e/0/w/i', title: ' 小李：\n在吗 ', shows: null }
    expect(await talks.open(TENANT, asked)).toBe('open')
    await talks.open(TENANT, asked)
    await talks.open(TENANT, { ...asked, request: 'im/reply/e/3/w/i' })
    const [first, again, other] = opened
    expect(first).toMatchObject({
      session: talks.named(TENANT, asked.request),
      title: '小李： 在吗',
    })
    expect(again).toEqual(first)
    expect([other?.session === first?.session, other?.operation === first?.operation]).toEqual([
      false,
      false,
    ])
  })

  it('has a title that fits, and is opened for nobody but a tenant', async () => {
    const { talks, opened } = session()
    const asked = {
      request: 'r',
      title: '长'.repeat(300),
      shows: { workspace: 'w', instance: 'i', place: 'there' },
    }
    await talks.open(TENANT, asked)
    expect([...(opened[0]?.title ?? '')]).toHaveLength(80)
    expect(opened[0]?.shows).toEqual(asked.shows)
    expect(await talks.open('nobody', asked)).toBe('refused')
    expect(() => talks.named('nobody', 'r')).toThrow('for a tenant')
  })
})

describe('a conversation that makes something for a colleague', () => {
  it('is opened as what it is, the same one for the same request', async () => {
    const { talks, opened } = session()
    const shows = { workspace: 'w', instance: 'i', place: 'there' }
    const asked = { request: 'im/job/c1', title: '给 小李 做：表', shows, isApart: true }
    expect(await talks.opensJob(TENANT, asked)).toBe('open')
    await talks.open(TENANT, { ...asked, request: 'im/reply/e' })
    expect(opened.map(({ what, isApart }) => [what, isApart])).toEqual([
      ['job', true],
      ['reply', false],
    ])
    expect(opened[0]?.session).toBe(talks.named(TENANT, asked.request))
    expect(await talks.opensJob('nobody', asked)).toBe('refused')
  })

  it('has its copy let land by its session, and nothing is to be let for a tenant that is none', async () => {
    const { talks, let_ } = session()
    expect([await talks.letsLand(TENANT, 's'), await talks.letsLand('nobody', 's')]).toEqual([
      'let',
      'let',
    ])
    expect(let_).toEqual(['s'])
  })

  it('goes on until nothing does and nothing wakes it', async () => {
    const { talks, state } = session()
    const at = async (stands: typeof state.stands) => {
      state.stands = stands
      return talks.rests(TENANT, 's')
    }
    expect(await at('quiet')).toBe('rests')
    expect(await at('frozen')).toBe('failed')
    for (const [outcome, is] of [
      ['completed', 'rests'],
      ['cancelled', 'rests'],
      ['handed-off', 'rests'],
      ['failed', 'failed'],
    ] as const) {
      state.run = { kind: 'terminal', terminal: { outcome } }
      expect([outcome, await at('quiet')]).toEqual([outcome, is])
      expect(await at('running')).toBe('going')
    }
    for (const stands of ['running', 'waiting'] as const)
      expect([stands, await at(stands)]).toEqual([stands, 'going'])
    expect(await at('archived')).toBe('gone')
    state.kind = 'none'
    expect(await at('quiet')).toBe('gone')
    state.kind = 'unavailable'
    expect(await at('quiet')).toBe('unknown')
    expect(await talks.rests('nobody', 's')).toBe('gone')
  })
})

describe('a round that is called off', () => {
  const legal = tenantCodec.parse(TENANT)
  if (!legal.ok) throw new Error('illegal test tenant')
  const input = async (request: string) => {
    const { sourceRequestIdentities } = await import('@omne-harness/session-contract')
    const asked = {
      tenant: legal.value,
      session: 's' as never,
      source: IM_SOURCES.message,
      request,
    }
    return sourceRequestIdentities(asked).input
  }
  const going = async (more: object = {}) => {
    const made = session()
    made.state.run = { kind: 'active', run: 'run-1' }
    made.state.work.pending = [await input(word.request)]
    Object.assign(made.state, more)
    return made
  }
  const off = (
    talks: ReturnType<typeof createTalks>,
    unread: readonly string[] | null = [word.request],
  ) => talks.callsOff(TENANT, { session: 's', unread })

  it('is the one that waits for the person without having read the words, and that very one', async () => {
    const { talks, ended } = await going()
    expect(await off(talks)).toBe('going')
    expect(await off(talks)).toBe('going')
    expect(ended.map(({ run }) => run)).toEqual(['run-1', 'run-1'])
    expect(ended[0]?.request).toBe(ended[1]?.request)
  })

  it('is none that has them in front of it, or that began with them', async () => {
    const { talks, state, ended } = await going()
    state.work.pending = []
    state.work.handed = [await input(word.request)]
    expect(await off(talks)).toBe('settled')
    expect(await off(talks, null)).toBe('going')
    expect(ended).toHaveLength(1)
  })

  it.each([
    ['going', { waits: false }],
    ['unknown', { waits: undefined }],
    ['unknown', { stops: 'later' }],
    ['unknown', { kind: 'unavailable' }],
    ['settled', { kind: 'none' }],
    ['settled', { run: { kind: 'terminal' } }],
  ])('is %s where %o', async (answer, more) => {
    const { talks } = await going(more)
    expect(await off(talks)).toBe(answer)
  })
})
