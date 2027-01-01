// @module-tag slow
import { expect, it } from 'vitest'
import { loginAccess } from '../../model/public-stream-support.ts'
import { onReleaseTreeRuns, pollUntil, toolCallsThenText } from '../../support/release-tree.ts'
import { SHELL, faceOf, settledSession } from '../../governance/tenant-settings-support.ts'

it('a login principal sets the Shell run permission to deny on the release tree and reads it back after a restart', async () => {
  const seen: unknown[] = []
  const exits = await onReleaseTreeRuns({ script: toolCallsThenText(() => []) }, [
    async tree => {
      const face = faceOf(tree)
      await settledSession(tree, 'hello')
      const { principal, tenant } = await loginAccess(tree)
      const item = { principal, tenant, owner: SHELL, item: 'run' }
      const pageAt = async (after: Parameters<typeof face.list>[0]['after']) => {
        const scope = { kind: 'asset' } as const
        const listed = await face.list({ principal, tenant, scope, after, limit: 100 })
        if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
        expect(listed.completeness).toBe('complete')
        return listed
      }
      const first = await pageAt(null)
      const items = [...first.items]
      for (let { next } = first; next !== null;) {
        const page = await pageAt(next)
        items.push(...page.items)
        next = page.next
      }
      const permissions = items.filter(value => value.kind === 'permission')
      const nameOf = (owner: (typeof permissions)[number]['owner']) =>
        owner.kind === 'asset' ? owner.name : owner.definitionId
      expect(
        permissions.map(value => `${nameOf(value.owner)}/${value.item}:${value.default}`).sort(),
      ).toEqual([
        'Agents/dispatch:auto',
        'Agents/message:auto',
        'Agents/read:auto',
        'Agents/report:auto',
        'AppView/act:auto',
        'AppView/inspect:auto',
        'AppView/invoke:auto',
        'AppView/shot:auto',
        'BkgToolCalls/invoke:auto',
        'Browser/act:ask',
        'Browser/network:ask',
        'Browser/view:auto',
        'Calendar/invoke:auto',
        'Canvas/arrange:auto',
        'Canvas/lock:deny',
        'Canvas/read:auto',
        'Code/run:auto',
        'Computer/careful:ask',
        'Computer/list:auto',
        'Computer/use:ask',
        'Computer/web:ask',
        'DRB/delete:ask',
        'DRB/release:ask',
        'DynamicWorkflow/read:auto',
        'DynamicWorkflow/run:auto',
        'Files/read:auto',
        'Files/write:ask',
        'Goal/propose:auto',
        'Goal/read:auto',
        'Goal/submit:auto',
        'Goal/track:auto',
        'IM/check:ask',
        'IM/draft:ask',
        'IM/follow:ask',
        'IM/give:ask',
        'IM/look:auto',
        'IM/reply:ask',
        'IM/start:ask',
        'IsolatedCopies/copy:auto',
        'IsolatedCopies/landing:auto',
        'IsolatedCopies/read:auto',
        'IsolatedCopies/undo:auto',
        'Jobs/cancel:auto',
        'Jobs/read:auto',
        'Jobs/start:auto',
        'LongRun/open:ask',
        'LongRun/read:auto',
        'LongRun/write:auto',
        'Loops/read:auto',
        'Loops/select:auto',
        'Models/call:ask',
        'Models/read:auto',
        'Notifications/read:auto',
        'Notifications/send:ask',
        'Notifications/subscribe:auto',
        'Notifications/triage:auto',
        'Office/look:auto',
        'Office/recalc:ask',
        'OmneExtensionPoints/read:auto',
        'OmneExtensions/change-let-through:ask',
        'OmneExtensions/change:auto',
        'OmneExtensions/clear-data:ask',
        'OmneExtensions/configure:ask',
        'OmneExtensions/connect-source:ask',
        'OmneExtensions/export:auto',
        'OmneExtensions/read:auto',
        'OmneExtensions/run-code:auto',
        'Schedules/activate:auto',
        'Schedules/draft:auto',
        'Schedules/read:auto',
        'Screen/observe:ask',
        'Screen/read:auto',
        'Sessions/invoke:auto',
        'Shell/host:ask',
        'Shell/network:ask',
        'Shell/read:auto',
        'Shell/run:auto',
        'Skills/invoke:auto',
        'SwitchWorkspace/invoke:ask',
        'TodoItems/invoke:auto',
        'Tools/discover:auto',
        'Tools/forward:auto',
        'Usage/invoke:auto',
        'Web/fetch:ask',
        'Web/read:auto',
        'Workspace/convention:ask',
        'Workspace/read:auto',
      ])
      // A gate its owner bounds at ask has only deny and ask; no layer bounds any gate.
      const boundedAtAsk = [
        'DRB/release',
        'DRB/delete',
        'LongRun/open',
        'IM/follow',
        'IM/draft',
        'IM/give',
        'OmneExtensions/change-let-through',
      ]
      const choicesOf = (value: (typeof permissions)[number]) =>
        boundedAtAsk.includes(`${nameOf(value.owner)}/${value.item}`)
          ? ['deny', 'ask']
          : ['deny', 'ask', 'auto']
      for (const value of permissions) {
        expect(value).toMatchObject({
          kind: 'permission',
          revision: '0',
          declaration: { title: expect.any(String), appliesAt: expect.any(String) },
          own: null,
          effective: { kind: 'value', value: value.default, source: 'default' },
          bound: null,
          editable: { kind: 'yes' },
        })
        expect(value.choices.map(choice => choice.value)).toEqual(choicesOf(value))
      }
      const before = await face.describe(item)
      expect(before).toMatchObject({ kind: 'described', item: { kind: 'permission', own: null } })
      if (before.kind !== 'described') throw new Error(JSON.stringify(before))
      const written = await face.set({
        ...item,
        operation: 'set-shell-deny',
        expectedRevision: before.item.revision,
        value: { kind: 'permission', pick: 'deny' },
      })
      expect(written).toEqual({
        kind: 'written',
        revision: String(Number(before.item.revision) + 1),
      })
      const after = await face.describe(item)
      expect(after).toMatchObject({
        kind: 'described',
        item: {
          kind: 'permission',
          own: 'deny',
          revision: String(Number(before.item.revision) + 1),
        },
      })
      seen.push(after)
    },
    async tree => {
      const face = faceOf(tree)
      await settledSession(tree, 'again')
      const { principal, tenant } = await loginAccess(tree)
      const reread = await pollUntil(
        'the tenant settings to open after the restart',
        () => face.describe({ principal, tenant, owner: SHELL, item: 'run' }),
        value => value.kind !== 'unavailable',
      )
      expect(reread).toEqual(seen[0])
    },
  ])
  expect(exits).toEqual([0, 0])
})
