import { expect, it } from 'vitest'
import type { HeldPermission, HeldTools } from '../src/model/lent.ts'
import { letsReply, replyingAt } from '../src/model/replying.ts'
import { replyingText } from '../src/model/words.ts'

const HERE = 'slack/group/C1'
const PICKS = ['auto', 'ask', 'deny'] as const
type Pick = (typeof PICKS)[number]
type Effective = Extract<HeldPermission['view'], { kind: 'permission' }>['effective']

const held = (effective: Effective, own?: Pick): HeldTools => ({
  kind: 'read',
  holdings: [
    { name: 'Shell', rows: [] },
    {
      name: 'IM',
      rows: [
        { key: 'k-start', view: { kind: 'permission', item: 'start', effective }, write: NONE },
        {
          key: 'k-reply',
          view: {
            kind: 'permission',
            item: 'reply',
            effective,
            targets: [
              { target: 'slack/group/C2', pick: 'auto' },
              ...(own === undefined ? [] : [{ target: HERE, pick: own }]),
            ],
          },
          write: NONE,
        },
      ],
    },
  ],
})
const NONE = { kind: 'none' } as const
const all = PICKS.flatMap(value =>
  [undefined, ...PICKS].map(own => [{ kind: 'value', value } as const, own] as const),
)

it.each(all)(
  'with %o for all and %s here, the switch shows what the permission comes to',
  (effective, own) => {
    const replying = replyingAt(held(effective, own), HERE)
    expect(replying).toMatchObject({
      key: 'k-reply',
      isOn: (own ?? effective.value) === 'auto',
      isBarred: false,
    })
  },
)

it.each(all)(
  'turned either way with %o for all and %s here, it comes to what was wanted',
  (effective, own) => {
    for (const wanted of [true, false]) {
      let now = own
      const writes: string[] = []
      const replying = replyingAt(held(effective, own), HERE)!
      letsReply(
        {
          set: (key, pick, target) => {
            writes.push(`${key} ${String(target)}`)
            now = pick as Pick
          },
          clear: (key, target) => {
            writes.push(`${key} ${String(target)}`)
            now = undefined
          },
        },
        replying,
        HERE,
        wanted,
      )
      expect(writes).toEqual([`k-reply ${HERE}`])
      expect(replyingAt(held(effective, now), HERE)?.isOn).toBe(wanted)
    }
  },
)

it('is off and cannot be turned on where the layer above forbids it, whatever is picked here', () => {
  for (const kind of ['prohibited', 'empty-bound'] as const) {
    const replying = replyingAt(held({ kind }, 'auto'), HERE)
    expect(replying).toMatchObject({ isOn: false, isBarred: true })
    expect(replyingText(replying)).toContain('设置里不许')
  }
})

it('says nothing of it while the settings cannot be read, or have no such permission', () => {
  const without: HeldTools = { kind: 'read', holdings: [{ name: 'IM', rows: [] }] }
  for (const nothing of [{ kind: 'reading' }, { kind: 'unreadable' }, without] as const)
    expect(replyingAt(nothing, HERE)).toBeNull()
  expect(replyingText(null)).toContain('读不到')
})
