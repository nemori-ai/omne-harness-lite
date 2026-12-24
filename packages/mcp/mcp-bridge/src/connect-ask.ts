import type { InvokeResult } from '@omne-harness/mcp-contract'
import type { ToolSourceResume } from '@omne-harness/tool-contract/provider'
import { encodeKept, type Kept } from './continuation.ts'
import type { PersonQuestion } from './form.ts'
import { notStarted } from './outcome.ts'
import type { Answer, AskingDeps } from './steps.ts'

/** The choice a person picks once the endpoint is connected; skipping the card is the other answer. */
export const CONNECTED_CHOICE = 'connected'
const QUESTION_ID = 'connect'
/** A person who says it is connected while it still is not is asked again this many times, then the call ends. */
export const MAX_CONNECT_ROUNDS = 3

/** A call the endpoint did not take because it has no usable sign-in yet: a person can connect it and the call goes on. */
export function needsConnection(result: InvokeResult): boolean {
  if (result.kind !== 'not-sent') return false
  const { reason } = result
  if (reason.kind === 'authorization-required') return true
  return reason.kind === 'credential-unavailable' && reason.cause !== 'unknown'
}

function questionOf(endpoint: string, action: string, again: boolean): PersonQuestion {
  const lead = again
    ? `${endpoint} 还没有连上。`
    : `agent 要用 ${endpoint} 的 ${action}，这个接入点还没有连上。`
  return {
    id: QUESTION_ID,
    title: `要先连上 ${endpoint}`,
    description: `${lead}到「资产 → MCP → ${endpoint}」点「连接」（连过又失效的是「重新连接」），在浏览器里登录并同意；用密钥的接入点就在那里填凭据。连好之后选「已连好」，这次调用会接着发出。不连就跳过，这次调用不发出。`,
    choices: [{ id: CONNECTED_CHOICE, label: '已连好' }],
  }
}

/** Puts the card to a person; `undefined` when no person can be asked here. */
export function askToConnect<P>(deps: AskingDeps<P>, kept: Kept): Answer | undefined {
  const again = kept.round > 1
  const request = deps.asking.person.request([questionOf(kept.ref.name, kept.action, again)])
  if (request === undefined) return undefined
  const next: Kept = { ...kept, on: 'connect', requests: [] }
  return {
    effect: 'suspended',
    suspension: {
      kind: 'suspended',
      state: encodeKept(next),
      wait: { kind: 'ask', key: 'input', contract: deps.asking.person.contract, request },
      closedResult: `The MCP endpoint ${kept.ref.name} is not connected, and the request to connect it was closed before anyone answered. Nothing was sent to the endpoint.`,
    },
  }
}

export const notConnected = (): Answer =>
  notStarted({
    kind: 'denied',
    why: 'the person did not connect the MCP endpoint',
    change: 'Do not call it again until they say it is connected',
  })

export type ConnectReplyReading = 'connected' | 'not-connected'

/** What the person answered the card with: only the one choice counts as connected. */
export function readConnectReply<P>(
  deps: AskingDeps<P>,
  call: ToolSourceResume<P>,
): ConnectReplyReading {
  const reply = deps.asking.person.reply(
    call.response as Parameters<typeof deps.asking.person.reply>[0],
  )
  if (reply?.kind !== 'answered') return 'not-connected'
  const answer = reply.answers.get(QUESTION_ID)
  return answer?.kind === 'choice' && answer.id === CONNECTED_CHOICE ? 'connected' : 'not-connected'
}

export const stillNotConnected = (): Answer =>
  notStarted({
    kind: 'closed',
    why: `the MCP endpoint is still not connected after the person was asked ${String(MAX_CONNECT_ROUNDS)} times`,
    instead: 'tell the person, and go on without it',
  })
