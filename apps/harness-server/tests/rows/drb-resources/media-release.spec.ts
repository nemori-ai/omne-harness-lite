// @module-tag slow
// The resource kind `media.object` on the release tree: a media object as a member of a DRB, read over drbs/v2.
import { describe, expect, it } from 'vitest'
import { referenceText } from '@omne-harness/media-protocol'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'
import { holdsOf, picture, stateOf, stranger } from '../media-canvas/support.ts'
import { drbsAs } from './person.ts'

const ABSENT = referenceText({
  storage: 'local',
  key: 'z'.repeat(32),
  mediaType: 'image/png',
  bytes: '64',
  digest: `sha256:${'0'.repeat(64)}`,
})

type MemberBody = {
  resolved: unknown
  availability: unknown
  operations: unknown
  changes: unknown
}
const body = (identity: string, home: string) => ({
  title: '海报',
  purpose: 'the poster as it was sent',
  scope: '',
  members: [
    { ref: { kind: 'media.object', identity }, role: { name: 'poster', purpose: 'the picture' } },
  ],
  request: `media ${String(identity.length)} ${home}`,
})

/** A DRB of the account of `home` with one media object as its member, and that member as drbs/v2 shows it. */
async function memberOf(tree: ReleaseTree, home: string, identity: string): Promise<MemberBody> {
  const call = drbsAs(tree, home)
  const made = await call('create', body(identity, home))
  expect(made.outcome, JSON.stringify(made.body)).toBe('succeeded')
  const shown = await call('show', { drb: made.body['drb'].id })
  expect(shown.outcome).toBe('succeeded')
  const { resolved, availability, operations, changes } = (
    shown.body['members'] as MemberBody[]
  )[0]!
  return { resolved, availability, operations, changes }
}

/** What creating a DRB with this member answers: a member that is not found is refused, and how one is written is told. */
async function refusedOf(tree: ReleaseTree, home: string, identity: string) {
  const made = await drbsAs(tree, home)('create', body(identity, home))
  const { code, reason, next } = made.body as Record<string, string>
  return [made.outcome, code, reason, next?.includes('a media object by its content reference')]
}

describe('a DRB that holds a media object, on the release tree', () => {
  it(
    'says what the object is, offers no operation, can only be read again and does not hold it; an object that is absent or of another tenant is no member',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const options = { script: toolCallsThenText(() => []) }
      const exitCode = await onReleaseTree(options, async tree => {
        const { port, home, storageRoot } = tree
        const owned = await picture(port, home, 6)
        const rest = {
          operations: {
            state: 'unsupported',
            reason:
              'a media object is seen where it is shown, on the DRB page and on the canvas; no command reads one by its reference',
          },
          changes: {
            state: 'query-only',
            how: 'show reads it again; the bytes of a media object never change',
          },
        }
        expect(await memberOf(tree, home, owned.text)).toEqual({
          resolved: { state: 'found', title: '图片 image/png 6×4', describe: '图片 image/png 6×4' },
          availability: { state: 'ready' },
          ...rest,
        })
        expect([await stateOf(port, home, owned.ref), holdsOf(storageRoot, owned.ref.key)]).toEqual(
          ['staged', []],
        )
        const refused = [
          'invalid',
          'member-not-found',
          'member 1 "poster" (media.object) is not there, or you may not see it',
          true,
        ]
        expect(await refusedOf(tree, home, ABSENT)).toEqual(refused)
        expect(await refusedOf(tree, home, 'not a reference')).toEqual(refused)
        expect(await refusedOf(tree, await stranger(tree), owned.text)).toEqual(refused)
      })
      expect(exitCode).toBe(0)
    },
  )
})
