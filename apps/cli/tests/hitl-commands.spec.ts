import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  commandMissing,
  commandUnrecognized,
  notLoggedIn,
  resultUncertain,
  commandRefused,
} from './support/expected.ts'
import {
  defaultAnswer,
  issuedProof,
  otherTenantText,
  sessionId,
  startFakeService,
  tenantText,
  type Answer,
  type FakeService,
  type Seen,
} from './support/fake-service.ts'
import { runInProcess } from './support/in-process.ts'

let root: string
let state: string
const services: FakeService[] = []

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'omne-hitl-')))
  state = join(root, 'state')
})
afterEach(async () => {
  await Promise.all(services.splice(0).map(service => service.close()))
  rmSync(root, { recursive: true, force: true })
})

const page = { items: [], next: null, snapshotRef: 'snapshot-1', completeness: 'complete' }

async function serve(answer?: (seen: Seen) => Answer | undefined): Promise<FakeService> {
  const service = await startFakeService(seen => {
    const given = answer?.(seen)
    if (given !== undefined) return given
    if (seen.operation === 'list-cards') return { outcome: 'succeeded', body: page }
    return defaultAnswer(seen)
  })
  services.push(service)
  return service
}

function cli(argv: readonly string[]) {
  return runInProcess(argv, { omneHome: state, homeDirectory: join(root, 'home') })
}

async function loggedIn(answer?: (seen: Seen) => Answer | undefined): Promise<FakeService> {
  const service = await serve(answer)
  expect(
    (await cli(['login', '--login-identifier', 'alice', '--server', service.origin])).code,
  ).toBe(0)
  return service
}

const hitlSeen = (service: FakeService) =>
  service.seen.filter(seen => seen.path.startsWith('/api/human-intervention/v3/'))
const card = (tenant: string) => ({
  request: { tenantRef: tenant, requestId: 'r-1' },
  cardId: 'q1',
})
const ref = ['--request', 'r-1', '--card', 'q1']

describe('list-cards', () => {
  it('without --session lists the pool of the login tenant, with --session the session entry', async () => {
    const service = await loggedIn()
    const pool = await cli(['list-cards'])
    const bySession = await cli([
      'list-cards',
      '--session',
      sessionId,
      '--state',
      'decided',
      '--limit',
      '5',
      '--cursor',
      'next-1',
    ])
    expect([pool.code, bySession.code]).toEqual([0, 0])
    const [first, second] = hitlSeen(service)
    expect(first?.path).toBe('/api/human-intervention/v3/list-cards')
    expect(first?.headers['authorization']).toBe(`Bearer ${issuedProof}`)
    expect(first?.headers['omne-acting-tenant']).toBeUndefined()
    expect(first?.body).toEqual({
      tenant: tenantText,
      filter: { states: ['pending'] },
      cursor: null,
      limit: 100,
    })
    expect(second?.body).toEqual({
      tenant: tenantText,
      filter: { states: ['decided'], sessionRef: sessionId },
      cursor: 'next-1',
      limit: 5,
    })
    expect(JSON.parse(pool.stdout)).toEqual({
      result: 'response',
      outcome: 'succeeded',
      body: page,
      request: { messageId: first?.messageId, tenant: tenantText },
    })
  })

  it.each([
    [
      '--state',
      'answered',
      'filter.states[0] is "answered"; allows one of "pending", "decided", "invalidated"',
    ],
    ['--limit', '0', 'limit is 0; allows a whole number from 1 to 100'],
    ['--limit', '101', 'limit is 101; allows a whole number from 1 to 100'],
    ['--limit', '07', undefined],
    ['--tenant', 'not-a-tenant', undefined],
  ])('%s %s is a usage error that sends nothing', async (option, value, reason) => {
    const service = await loggedIn()
    const result = await cli(['list-cards', option, value])
    expect(result.code).toBe(2)
    expect(result.stderr).toBe(
      reason === undefined
        ? commandUnrecognized('list-cards')
        : commandRefused('list-cards', reason),
    )
    expect(hitlSeen(service)).toEqual([])
  })
})

describe('read-card', () => {
  it('builds the card reference from the tenant, --request and --card', async () => {
    const service = await loggedIn()
    const result = await cli(['read-card', ...ref, '--tenant', otherTenantText])
    expect(result.code).toBe(3)
    expect(hitlSeen(service)[0]?.path).toBe('/api/human-intervention/v3/read-card')
    expect(hitlSeen(service)[0]?.body).toEqual({
      tenant: otherTenantText,
      card: card(otherTenantText),
    })
    expect(JSON.parse(result.stdout).request).toEqual({
      messageId: hitlSeen(service)[0]?.messageId,
      tenant: otherTenantText,
    })
  })
})

describe('a release card on the human channel', () => {
  const option = (id: string, label: string, description: string, offered = true) => ({
    id,
    label,
    description,
    offered,
    lasting: false,
  })
  const release = (detail?: object) => ({
    cardId: 'q1',
    kind: 'release',
    title: '要执行 Notifications send，放行吗？',
    description: '下面是 agent 要执行的这一次调用。',
    declineConsequence: '这一次调用不执行。',
    target: { tool: 'Notifications', command: 'send', preview: '' },
    arguments: { text: '{"title":"T"}', truncated: false, digest: 'd' },
    origin: { session: 'ses-1', agent: 'exe-1' },
    gateTitle: '发送',
    ...(detail === undefined ? {} : { detail }),
    options: [
      option('deny-once', '本次不放行', '这一次调用不执行'),
      option('allow-once', '本次放行', '只执行这一次调用，参数不变'),
      option('allow-session', '本会话放行', '这个会话里「Notifications：发送」不再问你'),
      option('allow-always', '始终放行', '把「Notifications：发送」设成自动', false),
      option('deny-always', '始终禁止', '把「Notifications：发送」设成禁止', false),
    ],
  })
  const item = (question: object) => ({
    card: {
      ref: { request: { tenantRef: tenantText, requestId: 'r-1' }, cardId: 'q1' },
      revision: '1',
      kind: 'pending',
      question,
    },
    origin: { kind: 'admission', sessionRef: sessionId, toolCallRef: 'call-1' },
    displayContext: 'an action in a session',
  })
  const given = {
    state: 'given',
    rows: [
      { label: '收件人', value: '你' },
      { label: '标签', value: ['a', 'b'] },
    ],
    typed: { kind: 'test.release@1', value: '{"title":"T"}' },
  }
  const reading = (question: object) => async () => {
    await loggedIn(seen =>
      seen.operation === 'read-card'
        ? { outcome: 'succeeded', body: { item: item(question) } }
        : undefined,
    )
    return cli(['read-card', ...ref])
  }

  it('says when a program made the action, in one line after the gate', async () => {
    const made = { ...release(), origin: { session: 'ses-1', agent: 'exe-1', program: true } }
    const result = await reading(made)()
    expect(result.code).toBe(0)
    expect(result.stderr.split('\n').slice(0, 3)).toEqual([
      '放行卡：Notifications send',
      '关口：发送',
      '来源：由程序发起',
    ])
    expect((await reading(release())()).stderr).not.toContain('来源')
  })

  it('says why it comes to the person all the same, where another looked at it first', async () => {
    const result = await reading({ ...release(), because: '没审成：审查没在时限内答完。' })()
    expect(result.stderr.split('\n')[2]).toBe('为什么问你：没审成：审查没在时限内答完。')
  })

  it('prints the call, its gate, what each option covers and the rows, and leaves the result as it was', async () => {
    const result = await reading(release(given))()
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout).body.item.card.question.detail).toEqual(given)
    expect(result.stderr).toBe(
      [
        '放行卡：Notifications send',
        '关口：发送',
        '  deny-once 本次不放行：这一次调用不执行',
        '  allow-once 本次放行：只执行这一次调用，参数不变',
        '  allow-session 本会话放行：这个会话里「Notifications：发送」不再问你',
        '  allow-always 始终放行：把「Notifications：发送」设成自动（现在不能选）',
        '  deny-always 始终禁止：把「Notifications：发送」设成禁止（现在不能选）',
        '详情：',
        '  收件人：你',
        '  标签：a、b',
        '',
      ].join('\n'),
    )
  })

  it('says the tool could not give a detail, and prints no detail when the card has none', async () => {
    const unavailable = await reading(release({ state: 'unavailable' }))()
    expect(unavailable.stderr).toContain('工具没能给出这次调用的详情\n')
    expect(unavailable.stderr).not.toContain('详情：')
    const none = await reading(release())()
    expect(none.stderr).not.toContain('详情')
  })

  it('prints the rows of an inquiry card that carries a detail, and nothing for one without', async () => {
    const asking = (detail?: object) => ({
      cardId: 'q1',
      kind: 'question',
      title: '这一页要你来操作',
      description: '登录页要人机校验。',
      declineConsequence: '这一步不做。',
      ...(detail === undefined ? {} : { detail }),
      options: [{ id: 'back', label: '交回', description: '你做完了' }],
    })
    const result = await reading(asking(given))()
    expect(result.code).toBe(0)
    expect(result.stderr).toBe(
      ['问询卡：这一页要你来操作', '详情：', '  收件人：你', '  标签：a、b', ''].join('\n'),
    )
    expect((await reading(asking())()).stderr).toBe('')
  })

  it('names a call of a function tool by the tool alone', async () => {
    const card = { ...release(), target: { tool: 'read_file', command: null, preview: '' } }
    const result = await reading(card)()
    expect(result.stderr.split('\n')[0]).toBe('放行卡：read_file')
  })

  it('prints every release card of a listed page, and nothing for a card of another kind', async () => {
    const question = {
      cardId: 'q2',
      kind: 'question',
      title: 'Which port?',
      description: 'Pick one',
      declineConsequence: 'The agent picks',
      options: [{ id: 'a', label: '8080', description: 'the default' }],
    }
    await loggedIn(seen =>
      seen.operation === 'list-cards'
        ? {
            outcome: 'succeeded',
            body: { ...page, items: [item(release(given)), item(question)] },
          }
        : undefined,
    )
    const listed = await cli(['list-cards'])
    expect(listed.code).toBe(0)
    expect(listed.stderr.match(/^放行卡：/gmu)).toHaveLength(1)
    expect(listed.stderr).toContain('  标签：a、b\n')
  })
})

describe('submit-reply', () => {
  const invalidated = (seen: Seen): Answer | undefined =>
    seen.operation === 'submit-reply'
      ? { outcome: 'succeeded', body: { kind: 'invalidated', reason: 'cancelled' } }
      : undefined

  it.each([
    [['--option', 'o2'], { kind: 'selection', optionId: 'o2' }],
    [['--text', 'my own words'], { kind: 'text', text: 'my own words' }],
    [['--decline'], { kind: 'decline' }],
  ] as const)('%j sends the reply %j', async (given, reply) => {
    const service = await loggedIn(invalidated)
    const result = await cli(['submit-reply', ...ref, '--revision', '3', ...given])
    expect(result.code).toBe(0)
    const sent = hitlSeen(service)[0]
    expect(sent?.path).toBe('/api/human-intervention/v3/submit-reply')
    expect(sent?.headers['authorization']).toBe(`Bearer ${issuedProof}`)
    const body = sent?.body as Record<string, unknown>
    expect(body).toEqual({
      tenant: tenantText,
      card: card(tenantText),
      expectedRevision: '3',
      reply,
      replyId: body['replyId'],
    })
    expect(JSON.parse(result.stdout).request).toEqual({
      messageId: sent?.messageId,
      replyId: body['replyId'],
      tenant: tenantText,
    })
    expect(body['replyId']).not.toBe(sent?.messageId)
  })

  it('--reply-id is sent as given', async () => {
    const service = await loggedIn(invalidated)
    await cli(['submit-reply', ...ref, '--revision', '0', '--decline', '--reply-id', 'reply-7'])
    expect(hitlSeen(service)[0]?.body['replyId']).toBe('reply-7')
  })

  it.each([
    [[]],
    [['--option', 'o1', '--text', 'words']],
    [['--option', 'o1', '--decline']],
    [['--decline', '--decline']],
  ])('%j is not exactly one reply: a usage error that sends nothing', async given => {
    const service = await loggedIn(invalidated)
    const result = await cli(['submit-reply', ...ref, '--revision', '0', ...given])
    expect(result.code).toBe(2)
    expect(result.stderr).toBe(commandUnrecognized('submit-reply'))
    expect(hitlSeen(service)).toEqual([])
  })

  it('a revision that is not decimal text is a usage error', async () => {
    const service = await loggedIn(invalidated)
    const result = await cli(['submit-reply', ...ref, '--revision', '01', '--decline'])
    expect(result.code).toBe(2)
    expect(hitlSeen(service)).toEqual([])
  })

  it.each([
    [
      { reason: 'unknown-option' },
      'omne submit-reply: the card has no such option, or it cannot be chosen now; read-card gives the id of each option\n',
    ],
    [{ reason: 'revision-shape' }, 'omne submit-reply: refused: revision-shape\n'],
    [{}, ''],
  ])(
    'a reply refused as invalid with %j says so in words, and leaves the result as it was',
    async (body, said) => {
      await loggedIn(seen =>
        seen.operation === 'submit-reply' ? { outcome: 'invalid', body } : undefined,
      )
      const result = await cli(['submit-reply', ...ref, '--revision', '0', '--option', '始终禁止'])
      expect(result.code).toBe(3)
      expect(result.stderr).toBe(said)
      expect(JSON.parse(result.stdout)).toMatchObject({ result: 'response', outcome: 'invalid' })
      expect(JSON.parse(result.stdout).body).toEqual(body)
    },
  )

  it.each([
    ['conflict', 3],
    ['basis-unavailable', 4],
    ['unknown', 5],
  ] as const)('the outcome %s exits %i', async (outcome, code) => {
    await loggedIn(seen => (seen.operation === 'submit-reply' ? { outcome, body: {} } : undefined))
    const result = await cli(['submit-reply', ...ref, '--revision', '0', '--decline'])
    expect(result.code).toBe(code)
    expect(JSON.parse(result.stdout)).toMatchObject({ result: 'response', outcome })
    expect(result.stderr).toBe(code === 5 ? resultUncertain('submit-reply') : '')
  })
})

describe('what every HITL command needs', () => {
  it.each([
    ['read-card', ['--request', 'r-1'], '--card'],
    ['read-card', ['--card', 'q1'], '--request'],
    ['submit-reply', ['--request', 'r-1', '--card', 'q1', '--decline'], '--revision'],
    ['submit-reply', ['--card', 'q1', '--revision', '0', '--decline'], '--request'],
  ])('%s %j names the missing %s and sends nothing', async (command, given, option) => {
    const service = await loggedIn()
    const result = await cli([command, ...given])
    expect(result).toMatchObject({ code: 2, stdout: '', stderr: commandMissing(command, option) })
    expect(hitlSeen(service)).toEqual([])
  })

  it.each([
    ['list-cards', []],
    ['read-card', ref],
    ['submit-reply', [...ref, '--revision', '0', '--decline']],
  ])('%s without a login exits 1 and sends nothing', async (command, given) => {
    const service = await serve()
    const result = await cli([command, ...given])
    expect(result).toMatchObject({ code: 1, stdout: '', stderr: notLoggedIn })
    expect(hitlSeen(service)).toEqual([])
  })

  it.each([
    ['list-cards', []],
    ['submit-reply', [...ref, '--revision', '0', '--decline']],
  ])('%s --tenant names another tenant of the login', async (command, given) => {
    const service = await loggedIn()
    await cli([command, ...given, '--tenant', otherTenantText])
    expect(hitlSeen(service)[0]?.body).toMatchObject({ tenant: otherTenantText })
  })
})

describe('a form card', () => {
  const SECRET = 'correct horse battery staple'
  const field = (name: string, label: string, extra: object = {}) => ({
    name,
    label,
    description: '',
    kind: 'text',
    values: [],
    required: false,
    secret: false,
    ...extra,
  })
  const form = {
    cardId: 'q1',
    kind: 'form',
    title: '登录商店',
    description: '下单要用你在商店的账号。',
    declineConsequence: '不填这张表',
    fields: [
      field('account', '账号', { required: true }),
      field('password', '密码', { secret: true }),
      field('plan', '套餐', {
        kind: 'choice',
        values: [
          { id: 'v1', label: '免费' },
          { id: 'v2', label: '专业' },
        ],
      }),
      field('count', '数量', { kind: 'number' }),
      field('gift', '礼品包装', { kind: 'boolean' }),
      field('extras', '加购', {
        kind: 'choices',
        values: [
          { id: 'v1', label: '贺卡' },
          { id: 'v2', label: '袋子' },
        ],
      }),
    ],
    destination: { kind: 'browser-origin', origin: 'https://shop.example.com' },
    remember: true,
    options: [{ id: 'o1', label: '我没有账号', description: '按游客下单' }],
  }
  const item = (question: object) => ({
    card: {
      ref: { request: { tenantRef: tenantText, requestId: 'r-1' }, cardId: 'q1' },
      revision: '3',
      kind: 'pending',
      question,
    },
    origin: { kind: 'tool', sessionRef: sessionId, toolCallRef: 'call-1' },
    displayContext: 'Ask',
  })
  const decided = { kind: 'invalidated', reason: 'cancelled' }
  const withCard = (question: object = form) =>
    loggedIn(seen => {
      if (seen.operation === 'read-card')
        return { outcome: 'succeeded', body: { item: item(question) } }
      return seen.operation === 'submit-form' ? { outcome: 'succeeded', body: decided } : undefined
    })
  const submit = (...given: readonly string[]) =>
    cli(['submit-form', ...ref, '--revision', '3', ...given])
  const sentForm = (service: FakeService) =>
    hitlSeen(service).filter(seen => seen.path.endsWith('/submit-form'))

  it('read-card prints what a person fills in, where the secret values go, and the other ways out', async () => {
    await withCard()
    const read = await cli(['read-card', ...ref])
    expect(read.code).toBe(0)
    expect(read.stderr).toBe(
      [
        '表单卡：登录商店',
        '加密的值只用在：https://shop.example.com',
        '  account（账号）：文字，必填',
        '  password（密码）：文字，加密',
        '  plan（套餐）：单选，可选 v1 免费、v2 专业',
        '  count（数量）：数字',
        '  gift（礼品包装）：是或否',
        '  extras（加购）：多选，可选 v1 贺卡、v2 袋子',
        '可以用 --remember 让它记住这次填的值',
        '另外的出路：',
        '  o1 我没有账号：按游客下单',
        '',
      ].join('\n'),
    )
  })

  it('a form with no secret field, nothing to remember and no other way out prints only its fields', async () => {
    await withCard({
      ...form,
      fields: [field('note', '备注')],
      destination: null,
      remember: false,
      options: [],
    })
    expect((await cli(['read-card', ...ref])).stderr).toBe(
      '表单卡：登录商店\n  note（备注）：文字\n',
    )
  })

  it('submit-form reads the card, sends each field by its kind in card order, and reads each secret value from the terminal', async () => {
    const service = await withCard()
    const result = await submit(
      '--field',
      'extras=v1,v2',
      '--field',
      'account=ada=lovelace',
      '--field',
      'plan=v2',
      '--field',
      'count=2.50',
      '--field',
      'gift=true',
      '--secret',
      'password',
      '--remember',
    )
    expect(result.code).toBe(0)
    expect(result.credentialReads).toBe(1)
    expect(hitlSeen(service).map(seen => seen.operation)).toEqual(['read-card', 'submit-form'])
    const [sent] = sentForm(service)
    const body = sent?.body as Record<string, unknown>
    expect(body).toEqual({
      tenant: tenantText,
      card: card(tenantText),
      expectedRevision: '3',
      replyId: body['replyId'],
      fields: [
        { name: 'account', value: { kind: 'text', text: 'ada=lovelace' } },
        { name: 'password', value: { kind: 'text', text: SECRET } },
        { name: 'plan', value: { kind: 'choice', id: 'v2' } },
        { name: 'count', value: { kind: 'number', decimal: '2.50' } },
        { name: 'gift', value: { kind: 'boolean', value: true } },
        { name: 'extras', value: { kind: 'choices', ids: ['v1', 'v2'] } },
      ],
      secretFields: ['password'],
      remember: true,
    })
    expect(JSON.parse(result.stdout).request).toEqual({
      messageId: sent?.messageId,
      replyId: body['replyId'],
      tenant: tenantText,
    })
    expect(result.stdout + result.stderr).not.toContain(SECRET)
  })

  it('a person may make a plain field secret, and a field left out is not sent', async () => {
    const service = await withCard()
    const result = await submit('--secret', 'account', '--reply-id', 'reply-7')
    expect(result.code).toBe(0)
    expect(result.credentialReads).toBe(1)
    expect(sentForm(service)[0]?.body).toEqual({
      tenant: tenantText,
      card: card(tenantText),
      expectedRevision: '3',
      replyId: 'reply-7',
      fields: [{ name: 'account', value: { kind: 'text', text: SECRET } }],
      secretFields: ['account', 'password'],
      remember: false,
    })
  })

  it.each([
    [['--field', 'other=1'], 'the card has no field "other"'],
    [['--secret', 'other'], 'the card has no field "other"'],
    [['--field', 'account'], '--field takes <name>=<value>'],
    [['--field', 'account=a', '--field', 'account=b'], 'the field "account" is given twice'],
    [['--field', 'account=a', '--secret', 'account'], 'the field "account" is given twice'],
    [['--secret', 'account', '--secret', 'account'], 'the field "account" is given twice'],
    [['--field', 'gift=maybe'], 'the field "gift" takes true or false'],
    [
      ['--field', 'password=hunter2'],
      'the field "password" is secret: name it with --secret and type its value at the prompt',
    ],
  ])('%j is refused before anything is submitted: %s', async (given, reason) => {
    const service = await withCard()
    const result = await submit(...given)
    expect(result.code).toBe(2)
    expect(result.stderr).toBe(`omne submit-form: ${reason}\n`)
    expect(result.credentialReads).toBe(0)
    expect(sentForm(service)).toEqual([])
  })

  it('a card that is not a form is refused, and a card that cannot be read reports that answer', async () => {
    const question = {
      cardId: 'q1',
      kind: 'question',
      title: form.title,
      description: form.description,
      declineConsequence: form.declineConsequence,
      options: form.options,
    }
    const service = await withCard(question)
    const result = await submit('--field', 'account=ada')
    expect(result.code).toBe(2)
    expect(result.stderr).toBe('omne submit-form: the card is not a form\n')
    expect(sentForm(service)).toEqual([])
    const denied = await loggedIn()
    const unread = await submit('--field', 'account=ada')
    expect(unread.code).toBe(3)
    expect(sentForm(denied)).toEqual([])
  })

  it('an empty secret value typed at the prompt is a usage error that submits nothing', async () => {
    const service = await withCard()
    const result = await runInProcess(
      ['submit-form', ...ref, '--revision', '3', '--secret', 'password'],
      {
        omneHome: state,
        homeDirectory: join(root, 'home'),
        credential: { kind: 'credential', value: '' },
      },
    )
    expect(result.code).toBe(2)
    expect(result.stderr).toBe('omne: empty secret\n')
    expect(sentForm(service)).toEqual([])
  })
})
