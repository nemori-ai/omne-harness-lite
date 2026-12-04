import { expect, it } from 'vitest'
import { userMessageId } from '@omne-harness/session-protocol'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { treeOf } from '../media-intake/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, type ReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'

type Session = ReleaseTree['clients']['session']
type Send = Parameters<Session['send-input']>[0]
type Withdraw = Parameters<Session['withdraw-input']>[0]

it(
  'withdraws an input over the release tree: refused when sent after, confirmed when sent before, the same answer again',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
      const session = await settledSession(tree, 'hello')
      const target = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
      const send = async (acceptId: string) =>
        tree.clients.session['send-input']({
          ...target,
          acceptId,
          inputId: acceptId,
          message: treeOf({
            id: await userMessageId(acceptId),
            role: 'user',
            blocks: [
              { kind: 'text', id: 'b1', visibility: { toHuman: true, toModel: true }, text: 'hi' },
            ],
          }),
        } as unknown as Send)
      const withdraw = (acceptId: string) =>
        tree.clients.session['withdraw-input']({ ...target, acceptId } as unknown as Withdraw)

      expect(await withdraw('first')).toMatchObject({
        outcome: 'succeeded',
        body: { kind: 'withdrawn', recovered: false },
      })
      expect(await send('first')).toMatchObject({ outcome: 'conflict' })
      expect(await send('second')).toMatchObject({ outcome: 'succeeded' })
      expect(await withdraw('second')).toMatchObject({
        outcome: 'succeeded',
        body: { kind: 'already-accepted', recovered: false },
      })
      expect(await withdraw('first')).toMatchObject({
        outcome: 'succeeded',
        body: { kind: 'withdrawn', recovered: true },
      })
    })
    expect(exitCode).toBe(0)
  },
)
