// @module-tag slow
// What a judging of goals reads of a line that works in a copy, on the release tree with a planned model.
import { createGoalHistory, type SessionCalls } from '@omne-harness/goal-session'
import { encodePosition } from '@omne-harness/session-reading'
import { tenantCodec } from '@omne-harness/legal-identity'
import { SHARED_SETTINGS } from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { sessionCopiesKey } from '../../../src/rows/workspace-copies/service.ts'
import { describeReminder } from '../../../src/rows/workspace-copies/written.ts'
import { plannedModel } from '../../support/planned-model.ts'
import { historyOf, onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { dispatcherIn, newBase, put, read, registered, report, shopIn, write } from './lines.ts'

const CHECK = 'test -f src/fee.ts'
const OPTIONS = {
  script: plannedModel,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const

it(
  'a file a person changed after it was read stands as written after that, and the check of the landing stands last as one that ran',
  { timeout: 480_000 },
  async () => {
    const settings = { [SHARED_SETTINGS]: JSON.stringify({ copies: { check: CHECK } }) }
    const root = shopIn(newBase(), { 'src/tax.ts': 'tax: none\n', ...settings })
    const exit = await onReleaseTree(OPTIONS, async tree => {
      const { begun, ended } = await dispatcherIn(tree, await registered(tree, root))
      const line = await begun('fee', [
        [read('src/tax.ts')],
        [write('src/fee.ts', 'fee: one\n')],
        [report('fee is done')],
      ])
      const session = String(line.session)
      await pollUntil(
        'the line to have read the file',
        () => historyOf(tree, session),
        entries => entries.some(({ kind }) => kind === 'message.tool'),
      )
      put(root, { 'src/tax.ts': 'tax: by hand\n' })
      expect((await ended(line.id)).landing?.kind).toBe('landed')

      const entries = await historyOf(tree, session)
      const tenant = tenantCodec.encode(tree.registrar().tenant)
      const calls = {
        callsAfter: async () => ({
          kind: 'read',
          value: { entries, next: null, segment: 1 },
        }),
      } as unknown as SessionCalls
      const describing = {
        ofCall: ({ tool }: { tool: string }) => ({
          tool,
          command: null,
          path: null,
          exit: null,
          writes: false,
          output: '',
        }),
        ofReminder: describeReminder,
      }
      const history = createGoalHistory(calls, describing, at =>
        tree.scope.get(sessionCopiesKey)!.happened(at),
      )
      const since = encodePosition({ session: line.session as never, entry: null })
      const answer = await history.calls(tenant.ok ? tenant.value : '', session, since)
      const seen = answer.kind === 'read' ? answer.value : []
      const told = seen.map(({ path, command, tool }) => path ?? command ?? tool)
      expect(told.toSorted()).toEqual(['Agents', 'Files', 'Files', 'src/tax.ts', CHECK].toSorted())
      expect(told.indexOf('src/tax.ts')).toBeGreaterThan(told.indexOf('Files'))
      expect(seen.at(-1)).toMatchObject({ command: CHECK, exit: 0, writes: false })
    })
    expect(exit).toBe(0)
  },
)
