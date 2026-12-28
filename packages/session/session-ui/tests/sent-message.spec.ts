import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DraftDesk } from '../src/model/draft-desk.ts'
import { SessionDriver } from '../src/model/session-driver.ts'
import { chipsBetween, joined, wordsOf, type Pointed, type Words } from '../src/model/words.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { memoryDrafts } from './fixtures/memory-drafts.ts'

const TENANT = { organization: 'org_0', account: 'acc_0' } as never
const PICTURE = {
  kind: 'image',
  ref: { storage: 's', key: 'k', mediaType: 'image/png', bytes: '1', digest: 'd' },
} as const
const CART: Pointed = {
  source: 'workspace',
  identity: 'cart',
  version: 'v1',
  shown: '@cart.ts',
  kind: '文件',
  icon: 'file',
  name: 'cart.ts',
  within: 'shop',
}
const WORDS = joined(wordsOf('看 '), chipsBetween('看 ', [CART], ''))
const GONE = {
  outcome: 'invalid',
  body: {
    field: 'value.mentions',
    reason: 'gone',
    refused: { code: 'mention-refused', mention: 0, why: 'gone' },
  },
}
const LIMITED = { outcome: 'limited', body: {} }
/** The name of a message is worked out on another thread, which takes as long as it takes. */
const beingNamed = new Set<Promise<unknown>>()
beforeEach(() => {
  const digest = crypto.subtle.digest.bind(crypto.subtle)
  vi.spyOn(crypto.subtle, 'digest').mockImplementation((...given) => {
    const name = digest(...given)
    beingNamed.add(name)
    void name.finally(() => beingNamed.delete(name))
    return name
  })
})
afterEach(() => void vi.restoreAllMocks())
/** Until nothing is being worked out any more, nor what comes of it. */
const settle = async () => {
  do {
    await Promise.all(beingNamed)
    await new Promise(resolve => setTimeout(resolve, 0))
  } while (beingNamed.size > 0)
}
const idOf = ({ body }: { body: unknown }) => (body as { acceptId: string }).acceptId

/** One page of the application: its driver over what this device keeps. */
async function page(kept = memoryDrafts()) {
  const fake = createFakeClient()
  const desk = new DraftDesk(kept.device, 50)
  const driver = new SessionDriver({
    client: fake.client,
    tenant: TENANT,
    outbox: desk.outbox('me'),
  })
  driver.openSession('ses_1')
  const box: Words[] = []
  const field = {
    restore: () => undefined,
    putBack: ({ words }: { words: Words }) => void box.push(words),
  }
  desk.show('me', 'ses_1', field)
  await settle()
  const send = async () => {
    await driver.send({
      words: WORDS,
      attachments: [PICTURE],
      mentions: [{ ...CART, by: 'person', at: { from: 2, to: 10 }, drafted: false } as never],
    })
    return fake.next('send-input')
  }
  const answer = async (
    operation: 'create-session' | 'send-input' | 'query-send-input',
    given: unknown,
  ) => {
    const call = await fake.next(operation)
    call.answer(given)
    await settle()
    return call
  }
  const inputs = () => {
    const { session } = driver.getState()
    return session.kind === 'open' ? session.inputs : []
  }
  /** What this device has of messages on their way. */
  const records = () =>
    [...kept.kept.entries()].flatMap(([key, value]) =>
      (JSON.parse(key) as string[]).length === 3
        ? [value as { acceptId: string; words: Words }]
        : [],
    )
  const visit = async (session: string) => {
    driver.openSession(session)
    await settle()
  }
  return { fake, desk, driver, kept, box, send, answer, inputs, records, visit }
}

/** It was sent, and nobody can tell whether it was taken. */
async function unsure() {
  const one = await page()
  const first = await one.send()
  first.answer({ outcome: 'uncertain' })
  await settle()
  await one.answer('query-send-input', { outcome: 'unknown' })
  return { ...one, first }
}

describe('a message known not to be taken, sent anew', () => {
  const resent = async () => {
    const one = await page()
    ;(await one.send()).answer(LIMITED)
    await settle()
    const [refused] = one.inputs()
    expect(refused?.status).toBe('refused')
    await one.driver.resend(refused!.acceptId)
    const again = await one.fake.next('send-input')
    await settle()
    return { ...one, again }
  }

  it('is on this device under its new id, whole, before it is handed over', async () => {
    const one = await resent()
    expect(one.records()).toMatchObject([{ acceptId: idOf(one.again), attachments: [PICTURE] }])
    expect(one.records()[0]?.words).toEqual(WORDS)
    const next = await page(one.kept)
    expect(next.inputs()).toMatchObject([{ acceptId: idOf(one.again), status: 'confirming' }])
  })

  it('refused then for a thing pointed at, all of it is back where it was written', async () => {
    const one = await resent()
    one.again.answer(GONE)
    await settle()
    expect(one.box.map(({ text }) => text)).toEqual([WORDS.text])
    expect(one.box[0]?.chips[0]?.refusal?.text).toContain('不在了')
    expect([one.inputs(), one.records()]).toEqual([[], []])
  })

  it('unknown then, it can be taken back', async () => {
    const one = await resent()
    one.again.answer({ outcome: 'uncertain' })
    await settle()
    await one.answer('query-send-input', { outcome: 'unknown' })
    one.driver.takeBack(idOf(one.again))
    await settle()
    expect([one.box, one.inputs(), one.records()]).toEqual([[WORDS], [], []])
  })
})

describe('words said from elsewhere than the composer', () => {
  it('are on this device as well, and can be taken back when nobody can tell of them', async () => {
    const one = await page()
    void one.driver.say({ kind: 'session', session: 'ses_1' }, '便笺上说的', [PICTURE])
    const said = await one.fake.next('send-input')
    expect(one.records()).toMatchObject([{ acceptId: idOf(said), attachments: [PICTURE] }])
    said.answer({ outcome: 'uncertain' })
    await settle()
    await one.answer('query-send-input', { outcome: 'unknown' })
    one.driver.takeBack(idOf(said))
    expect(one.box.map(({ text }) => text)).toEqual(['便笺上说的'])
    expect(one.inputs()).toEqual([])
  })

  it('for a session made for them are too, once there is one', async () => {
    const one = await page()
    one.driver.createSession({
      first: { text: '第一句', acceptId: 'a', inputId: 'i', messageId: 'm' },
    })
    await one.answer('create-session', {
      outcome: 'succeeded',
      body: { session: 'ses_new', recovered: false },
    })
    await one.fake.next('send-input')
    expect(one.records()).toMatchObject([{ acceptId: 'a', words: { text: '第一句' } }])
  })

  it('that could not be put back stay where they were said', async () => {
    const one = await unsure()
    one.desk.taken('me', 'ses_1', idOf(one.first))
    one.driver.takeBack(idOf(one.first))
    expect(one.inputs()).toHaveLength(1)
  })
})

describe('sent once more under the same id', () => {
  it.each([
    ['limited', LIMITED],
    ['not handed over', { outcome: 'unavailable' }],
  ])(
    '%s, answered while another session was open: it is as unknown as before, and never sent under another id',
    async (_, given) => {
      const one = await unsure()
      const id = idOf(one.first)
      await one.driver.sendAgain(id)
      const again = await one.fake.next('send-input')
      expect(idOf(again)).toBe(id)
      await one.visit('ses_2')
      again.answer(given)
      await settle()
      await one.visit('ses_1')
      expect(one.inputs()).toMatchObject([{ acceptId: id, status: 'confirming' }])
      await one.driver.resend(id)
      await one.answer('query-send-input', { outcome: 'unknown' })
      expect(one.inputs()).toMatchObject([{ acceptId: id, status: 'unknown' }])
      await one.driver.sendAgain(id)
      await one.visit('ses_2')
      await one.visit('ses_1')
      ;(await one.fake.next('send-input')).answer(given)
      await settle()
      expect(one.inputs()).toMatchObject([{ acceptId: id, status: 'unknown' }])
    },
  )
})

describe('whether it left', () => {
  it('is written down as maybe before it is handed over, in one write', async () => {
    const one = await page()
    let writes = 0
    const { writeAll } = one.kept.device
    Object.assign(one.kept.device, {
      writeAll: (...told: Parameters<typeof writeAll>) => ((writes += 1), writeAll(...told)),
    })
    await one.send()
    expect(writes).toBe(1)
    const next = await page(one.kept)
    expect([next.box, next.inputs()]).toMatchObject([[], [{ status: 'confirming' }]])
  })

  it('is told not to have only by the connection: then it is back where it was written once opened again', async () => {
    const one = await page()
    ;(await one.send()).answer({ outcome: 'unavailable' })
    await settle()
    const next = await page(one.kept)
    expect([next.box, next.inputs(), next.records()]).toEqual([[WORDS], [], []])
    expect(next.desk.says('me', 'ses_1').note).toBe(
      '这一句没有发出去：连不上服务，这条消息没有发出去。',
    )
  })

  it('asked after and not found, it stays where it was said', async () => {
    const one = await page()
    await one.send()
    const next = await page(one.kept)
    await next.answer('query-send-input', { outcome: 'not-committed', body: {} })
    expect([next.box, next.inputs()]).toMatchObject([[], [{ status: 'unknown' }]])
  })
})

describe('a command asked after', () => {
  it('and done leaves nothing where it was said', async () => {
    const one = await page()
    ;(await one.send()).answer({ outcome: 'uncertain' })
    await settle()
    await one.answer('query-send-input', { outcome: 'succeeded', body: { command: true } })
    expect([one.inputs(), one.records()]).toEqual([[], []])
  })
})

describe('a draft that another version wrote', () => {
  it('takes no message away with it: known not to be taken, it stays where it was said', async () => {
    const one = await page()
    ;(await one.send()).answer(LIMITED)
    await settle()
    one.kept.kept.set('["me","ses_1"]', { format: 'omne/session-draft@2' })
    const next = await page(one.kept)
    expect([next.box, next.inputs(), next.records()]).toMatchObject([
      [],
      [{ status: 'refused' }],
      [{ words: { text: WORDS.text } }],
    ])
    const last = await page(one.kept)
    expect(last.inputs()).toHaveLength(1)
  })
})
