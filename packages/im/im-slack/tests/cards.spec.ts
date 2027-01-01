import type { CardFace, Press } from '@omne-harness/im-contract'
import { afterEach, describe, expect, it } from 'vitest'
import { connected, ledger, until } from './account.ts'

const open: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close()
})
const FACE: CardFace = {
  text: '发给小李：\n报价周四能给吗？',
  buttons: [
    { value: 'k:yes', label: '放行', isMain: true },
    { value: 'k:no', label: '不放行', isMain: false },
  ],
}

async function shown() {
  const { slack, provider, access } = await connected()
  open.push(slack.close)
  const book = ledger()
  const links = async (cursor: string | null, on = book.on) => {
    const link = await provider.connect({ ...access(), ...on, cursor })
    open.push(link.close)
    return link
  }
  const link = await links(null)
  const person = slack.user('xiaoli')
  const sent = await provider.card?.({ ...access(), id: 'c1', person, face: FACE })
  if (sent?.kind !== 'sent') throw new Error(`the card: ${String(sent?.kind)}`)
  const room = sent.place
  const ts = sent.id.slice(room.length + 1)
  return { slack, provider, access, book, link, links, person, message: sent.id, room, ts }
}

describe('a card on Slack', () => {
  it('goes to the private talk, once where its answer is lost, and is found there by its mark', async () => {
    const { slack, provider, access, person, room } = await shown()
    slack.faults.loseAnswers = 1
    const input = { ...access(), id: 'c2', person, face: FACE }
    expect((await provider.card?.(input))?.kind).toBe('unknown')
    expect(await slack.reads('xiaoli', room)).toHaveLength(2)
    const to = { place: null, person, topic: null }
    const since = new Date().toISOString()
    const looked = { ...access(), id: 'c2', to, text: FACE.text, since, byText: false }
    expect(await provider.find(looked)).toMatchObject({ kind: 'found', place: room })
  })

  it('takes a word hung on it for an answer to it, and no other word', async () => {
    const { slack, book, message, room, ts } = await shown()
    await slack.say('xiaoli', room, '改到周五', { thread: ts })
    await slack.say('xiaoli', room, '另一句')
    await until(() => book.said().length === 2)
    expect(book.said().map(({ text, quotes, topic }) => [text, quotes, topic])).toEqual(
      expect.arrayContaining([
        ['改到周五', message, null],
        ['另一句', null, null],
      ]),
    )
  })

  it('has a word hung on it while nobody listened fetched, where only the card is known', async () => {
    const { slack, book, links, message, room, ts, link } = await shown()
    await slack.say('xiaoli', room, '先说一句')
    await until(() => book.said().length === 1)
    await link.close()
    await slack.say('xiaoli', room, '改到周五', { thread: ts })
    const second = ledger()
    second.goingOn.push({ place: null, topic: null, sent: [message] })
    await links(book.cursor, second.on)
    await until(() => second.said().some(({ quotes }) => quotes === message))
  })

  it('does not say that a press arrived while it could not be taken', async () => {
    const { slack, link, links, room, ts } = await shown()
    await link.close()
    const taken: Press[] = []
    let isAway = true
    const pressed = async (press: Press) => {
      if (isAway) throw new Error('the storage is away')
      taken.push(press)
    }
    await links(null, { ...ledger().on, pressed })
    expect(await slack.press('xiaoli', room, ts, 'k:yes')).toBe(false)
    isAway = false
    expect(await slack.press('xiaoli', room, ts, 'k:yes')).toBe(true)
    expect(taken).toMatchObject([{ value: 'k:yes', place: { kind: 'private' } }])
  })
})
