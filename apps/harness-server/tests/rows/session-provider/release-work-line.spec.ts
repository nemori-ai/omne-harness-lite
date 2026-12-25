// @module-tag slow
import { expect, it } from 'vitest'
import { judgeMessage } from '@omne-harness/message'
import {
  inputSourceName,
  sourceRequestIdentities,
  type SessionId,
} from '@omne-harness/session-contract'
import { sessionContinuityKey, sessionLineKey } from '@omne-harness/session-cordis-contract/cordis'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { issueEntrySystemPrincipal } from '../../../src/entry/agent-host-principal.ts'
import { SESSION_CONTINUITY_HANDOFF_COMPONENT } from '../../../src/rows/authorization/grants.ts'
import { acceptAlong, sessionsPortDeps } from '../../../src/rows/session-input-sources/port.ts'
import { SESSION_HANDOFF_SOURCE } from '../../../src/rows/session-provider/continuity-handoff.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADDING = 'memo '.repeat(8_000)
const TITLE = '查清构建为什么慢'
const TODOS = ['量一次完整构建', '找出最慢的三步']
const WORD = 'SYSTEM-WORD the build machine is back'
const SAID = 'PERSON-WORDS one more thing about the old page'
type Item = Readonly<{
  session: string
  origin?: string | null
  title?: string | null
  pinned?: boolean
}>
type Call = Readonly<{ tool: string; arguments: object }>

/** The agent notes two to-dos and fills its context until its session hands off; the successor lists its to-dos and stops. */
function agentScript(before: Asked[], after: Asked[]): GatewayScript {
  return ({ asked }) => {
    const serving = { model: asked.model, provider: 'Moonshot AI' }
    const reply = (text: string, call?: Call) => ({
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        { ...serving, choices: [{ delta: { content: text } }] },
        ...(call === undefined
          ? []
          : [
              {
                ...serving,
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: `call_${String(before.length)}_${String(after.length)}`,
                          type: 'function',
                          function: { name: call.tool, arguments: JSON.stringify(call.arguments) },
                        },
                      ],
                    },
                  },
                ],
              },
            ]),
        { choices: [{ delta: {}, finish_reason: call === undefined ? 'stop' : 'tool_calls' }] },
      ]),
    })
    if (asked.mentions(BATON)) {
      after.push(asked)
      const list = { tool: 'TodoItems', arguments: { command: 'list', params: {} } }
      return after.length === 1 ? reply('What is left?', list) : reply('done')
    }
    if (after.length > 0) return reply('done')
    before.push(asked)
    const text = TODOS[before.length - 1]
    if (text !== undefined)
      return reply('Noted.', {
        tool: 'TodoItems',
        arguments: { command: 'add', params: { text } },
      })
    if (before.length > 90) throw new Error('the long conversation did not hand off')
    return reply(`STEP ${String(before.length)}: ${PADDING}`, {
      tool: 'Ask',
      arguments: { command: 'unknown-command', params: {} },
    })
  }
}

const count = (entries: readonly Entry[], kind: string): number =>
  entries.filter(entry => entry.kind === kind).length
const quiet = (entries: readonly Entry[]): boolean =>
  count(entries, 'run.started') > 0 &&
  count(entries, 'run.started') === count(entries, 'run.terminal')
const says = (entries: readonly Entry[], text: string): number =>
  entries.filter(
    entry => entry.kind.startsWith('message.') && JSON.stringify(entry.payload).includes(text),
  ).length

/** One input of the system, sent as any part of the system sends one: to the session it knows. */
async function tell(tree: ReleaseTree, address: string, request: string) {
  const { tenant } = tree.registrar()
  const source = inputSourceName(SESSION_HANDOFF_SOURCE)
  const accept = sessionsPortDeps(tree.scope).accept()
  if (accept === undefined) throw new Error('Session is not there')
  const principal = issueEntrySystemPrincipal(tree.env, SESSION_CONTINUITY_HANDOFF_COMPONENT)
  const visibility = { toHuman: true, toModel: true }
  return acceptAlong(accept, address as SessionId, session => {
    const ids = sourceRequestIdentities({ tenant, source, request, session })
    const message = judgeMessage({
      id: `msg_${ids.input.slice(0, 40)}`,
      role: 'system_reminder',
      blocks: [{ kind: 'text', id: 'blk_word', visibility, text: WORD }],
    })
    if (!('ok' in message)) throw new Error('no message')
    const origin = { owner: 'test', record: request, revision: '1', digest: 'sha256:word' }
    const value = {
      kind: 'ordinary',
      input: ids.input,
      message: message.ok,
      origin,
      source,
    } as const
    return { principal, tenant, session, operation: ids.accept, value }
  })
}

it(
  'the session that takes the work over has its to-dos, its title and its pin; what the system sends to the origin reaches it once, and what a person says in the origin stays there',
  { timeout: 480_000 },
  async () => {
    const before: Asked[] = []
    const after: Asked[] = []
    const options = {
      script: agentScript(before, after),
      permission: 'bypass-permissions',
      model: 'moonshotai/kimi-k2.7-code',
      compactionTriggerPercent: '20',
      unacknowledgedResults: 8,
      extraHistoryKinds: ['message.system_reminder', 'session.handed-off'],
    }
    await onReleaseTree(options, async tree => {
      const tenant = tenantOf(savedTenant(tree.home))
      const { session: client } = tree.clients
      const origin = await tree.startSession(`Find out why the build is slow. ${PADDING}`)
      const at = { tenant, session: sessionRef(origin) }
      const named = await client['rename-session']({ ...at, controlId: 'name', title: TITLE })
      expect(named).toMatchObject({ outcome: 'succeeded' })
      const pinned = await client['pin-session']({ ...at, controlId: 'pin', pinned: true })
      expect(pinned).toMatchObject({ outcome: 'succeeded' })

      const list = async (): Promise<readonly Item[]> => {
        const answer = await client['list-sessions']({ tenant, cursor: null })
        return answer.outcome === 'succeeded' ? (answer.body.sessions as readonly Item[]) : []
      }
      const successor = await pollUntil(
        'the session to hand off',
        async () => (await list()).find(item => item.origin === origin)?.session ?? '',
        found => found !== '',
      )
      const settled = (session: string) =>
        pollUntil(`${session} to be quiet`, () => historyOf(tree, session), quiet)
      await settled(origin)
      await settled(successor)

      const rows = (await list()).map(({ session, title, pinned: pin = false }) => [
        session,
        title,
        pin,
      ])
      expect(rows).toContainEqual([successor, TITLE, true])
      expect(rows).toContainEqual([origin, TITLE, false])
      for (const text of TODOS) expect(after[1]?.mentions(text)).toBe(true)

      const line = tree.scope.get(sessionLineKey)
      const continuity = tree.scope.get(sessionContinuityKey)
      const lineFrom = (session: string) =>
        line!.read({ tenant: tree.registrar().tenant, session: session as SessionId })
      const whole = {
        kind: 'line',
        line: origin,
        segments: [origin, successor],
        created: true,
      }
      expect(await lineFrom(origin)).toEqual(whole)
      expect(await lineFrom(successor)).toEqual(whole)
      expect(await lineFrom('ses_no_such_session')).toEqual({ kind: 'none' })

      expect(await tell(tree, origin, 'word-1')).toMatchObject({ ok: { recovered: false } })
      expect(await tell(tree, origin, 'word-1')).toMatchObject({ ok: { recovered: true } })
      await pollUntil(
        'the word to be answered by the session that goes on',
        () => historyOf(tree, successor),
        entries => count(entries, 'run.started') === 2 && quiet(entries),
      )
      expect(says(await historyOf(tree, successor), WORD)).toBeGreaterThan(0)
      const untouched = await historyOf(tree, origin)
      expect(count(untouched, 'run.started')).toBe(1)
      expect(says(untouched, WORD)).toBe(0)

      const said = await tree.cli(['send-input', '--session', origin, '--text', SAID])
      expect(said.status, said.stderr).toBe(0)
      await pollUntil(
        'the person to be answered in the origin',
        () => historyOf(tree, origin),
        entries => count(entries, 'run.started') === 2 && quiet(entries),
      )
      expect(says(await historyOf(tree, successor), SAID)).toBe(0)

      const archived = await client['archive-session']({ ...at, controlId: 'archive' })
      expect(archived).toMatchObject({ outcome: 'succeeded' })
      expect(await lineFrom(origin)).toEqual(whole)
      expect(await lineFrom(successor)).toEqual(whole)
      expect(
        await continuity!.read({
          tenant: savedTenant(tree.home),
          origin,
          session: successor,
        }),
      ).toEqual({ kind: 'continues' })
      expect(await tell(tree, origin, 'word-2')).toMatchObject({ ok: { recovered: false } })
      await settled(successor)
      expect(says(await historyOf(tree, origin), WORD)).toBe(0)
    })
  },
)
