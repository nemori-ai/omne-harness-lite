import { describe, expect, it } from 'vitest'
import {
  releaseCard,
  type ReleaseCardAction,
  type ReleaseCardLanding,
  type ReleaseOffer,
  type ReleaseOption,
} from '@omne-harness/authorization'

const action: ReleaseCardAction = {
  tool: 'Browser',
  command: 'act',
  preview: 'click 登录',
  gateTitle: '在页面上动作',
  effectiveArguments: '{"command":"act"}',
  session: 'session-1',
  agent: 'coding',
}
const all: ReleaseOffer = {
  'deny-once': true,
  'allow-once': true,
  'allow-session': true,
  'deny-session': true,
  'allow-always': true,
  'deny-always': true,
}
const SITE = 'https://example.com'
const GATE = '「Browser：在页面上动作」'

const optionOf = (landing: ReleaseCardLanding | undefined, id: ReleaseOption) => {
  const card = releaseCard(landing === undefined ? action : { ...action, landing }, all)
  const found = card.options.find(option => option.id === id)
  if (found === undefined) throw new Error(id)
  return { offered: found.offered, scope: found.scope }
}

const COLUMNS = {
  'a gate not targeted': undefined,
  'a target read': { kind: 'target', key: SITE },
  'a target that could not be read': { kind: 'unread' },
} as const satisfies Readonly<Record<string, ReleaseCardLanding | undefined>>

describe('which options a release card offers, and for what (table two, the options)', () => {
  it.each(Object.entries(COLUMNS))('offers the two once options as asked at %s', (_, landing) => {
    for (const id of ['deny-once', 'allow-once'] as const)
      expect(optionOf(landing, id)).toEqual(optionOf(undefined, id))
  })

  it('offers the release for the session for the whole gate, for this target, or not at all', () => {
    expect(optionOf(COLUMNS['a gate not targeted'], 'allow-session')).toEqual({
      offered: true,
      scope: `这个会话里${GATE}不再问你；设置变了会重新问`,
    })
    expect(optionOf(COLUMNS['a target read'], 'allow-session')).toEqual({
      offered: true,
      scope: `这个会话里${GATE}在 ${SITE} 上不再问你；设置变了会重新问`,
    })
    expect(optionOf(COLUMNS['a target that could not be read'], 'allow-session').offered).toBe(
      false,
    )
  })

  it('offers the prohibition for the session for the whole gate, for this target, or not at all', () => {
    const undone = '；别的对话不变，在这段对话的「更多」里能改回'
    expect(optionOf(COLUMNS['a gate not targeted'], 'deny-session')).toEqual({
      offered: true,
      scope: `这段对话里${GATE}不再执行，也不再问你${undone}`,
    })
    expect(optionOf(COLUMNS['a target read'], 'deny-session')).toEqual({
      offered: true,
      scope: `这段对话里${GATE}在 ${SITE} 上不再执行，也不再问你${undone}`,
    })
    expect(optionOf(COLUMNS['a target that could not be read'], 'deny-session').offered).toBe(false)
  })

  it.each([
    ['allow-always', '自动'],
    ['deny-always', '禁止'],
  ] as const)('offers %s for the whole gate, for this target, or not at all', (id, pick) => {
    expect(optionOf(COLUMNS['a gate not targeted'], id)).toEqual({
      offered: true,
      scope: `把${GATE}在你的租户里设成${pick}，所有会话下一次起生效`,
    })
    expect(optionOf(COLUMNS['a target read'], id)).toEqual({
      offered: true,
      scope: `把${GATE}在 ${SITE} 上设成${pick}，你的租户里所有会话下一次起生效`,
    })
    expect(optionOf(COLUMNS['a target that could not be read'], id).offered).toBe(false)
  })

  it('calls a target by its name where it has one, and nowhere by its key', () => {
    const named = { kind: 'target', key: 'com.example.mail https:', name: 'Mail https:' } as const
    for (const id of ['allow-session', 'deny-session', 'allow-always', 'deny-always'] as const) {
      expect(optionOf(named, id).scope).toContain('在 Mail https: 上')
      expect(optionOf(named, id).scope).not.toContain('com.example')
    }
  })

  it('never offers what the issuer cannot offer, whatever the target', () => {
    const none: ReleaseOffer = { ...all, 'allow-session': false, 'allow-always': false }
    const card = releaseCard({ ...action, landing: { kind: 'target', key: SITE } }, none)
    expect(card.options.filter(option => option.offered).map(option => option.id)).toEqual([
      'deny-once',
      'allow-once',
      'deny-session',
      'deny-always',
    ])
  })
})
