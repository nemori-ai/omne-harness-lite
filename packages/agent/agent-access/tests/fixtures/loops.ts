import type { Principal } from '@omne-harness/access-cordis-contract'
import type {
  LoopStandingFrame,
  SessionLoopAt,
  SessionLoopListener,
  SessionLoopRead,
  SessionLoops,
} from '@omne-harness/agent-access'
import { agentProtocol, type SessionLoopBody } from '@omne-harness/agent-protocol'
import { readJsonText, type JsonLimits } from '@omne-harness/json-text'
import { TENANT } from './world.ts'

const limits: JsonLimits = {
  maxBytes: 100_000,
  maxDepth: 50,
  maxItems: 10_000,
  maxMembers: 100,
  maxStringLength: 10_000,
  maxNumberLength: 100,
}
export const SESSION = 'a'.repeat(64)
const { operations, observations } = agentProtocol

function tree(value: unknown) {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('sample is not JSON')
  return read.value
}

/** The opening value of both the read and the observation, read by the codec as the entry does. */
export function openOf(session = SESSION) {
  const read = operations['read-session-loop'].body.read(tree({ tenant: TENANT, session }), limits)
  if (!read.ok) throw new Error('sample did not read')
  return read.value
}

const GRAPH = { start: 'take', nodes: { take: { kind: 'take', exits: { taken: { to: 'take' } } } } }
const PINNED = {
  pin: { kind: 'named', name: 'default', version: '3' },
  attendance: 'attended',
  graph: GRAPH,
}
const standingAt = (node: string) => ({
  regions: [{ path: [], node, call: 2, walked: [] }],
  detached: [],
  exits: [{ node: 'take', exit: 'taken', to: 'take', times: 1 }],
})
function loopOf(sample: unknown): SessionLoopBody {
  const read = operations['read-session-loop'].outcomes.succeeded.read(tree(sample), limits)
  if (!read.ok) throw new Error('the loop sample did not read')
  return read.value
}
export const LOOPS = {
  driven: loopOf({
    kind: 'driven',
    execution: 'exec-1',
    loop: PINNED,
    revision: '4',
    standing: standingAt('model'),
  }),
  undriven: loopOf({ kind: 'undriven', execution: 'exec-1', loop: PINNED }),
  idle: loopOf({ kind: 'idle', next: { pin: PINNED.pin, graph: GRAPH } }),
}

export function stands(execution: string, revision: number, node = 'model'): LoopStandingFrame {
  const sample = {
    kind: 'standing',
    execution,
    revision: String(revision),
    standing: standingAt(node),
  }
  const read = observations['observe-session-loop'].frame.read(tree(sample), limits)
  if (!read.ok || read.value.kind !== 'standing') throw new Error('the frame sample did not read')
  return read.value
}

type LoginAnswer = 'acting' | 'denied' | 'basis-unavailable' | 'throws'
type Watched = 'watching' | 'absent' | 'unavailable' | 'throws'

/** The ports of the loop of a session, with what each answers, what each was asked, and the listener a watch left. */
export function loopWorld() {
  const principal = { tenant: TENANT } as unknown as Principal
  const state = {
    login: 'acting' as LoginAnswer,
    read: { kind: 'read', loop: LOOPS.driven } as SessionLoopRead | 'throws',
    watch: 'watching' as Watched,
    present: true,
  }
  const actedFor: string[] = []
  const asked: SessionLoopAt[] = []
  const listeners: SessionLoopListener[] = []
  let stopped = 0
  const loops: SessionLoops = {
    async read(at) {
      asked.push(at)
      if (state.read === 'throws') throw new Error('the session is gone')
      return state.read
    },
    async watch(at, listener) {
      asked.push(at)
      if (state.watch === 'throws') throw new Error('the session is gone')
      if (state.watch !== 'watching') return state.watch
      listeners.push(listener)
      return () => {
        stopped += 1
      }
    },
  }
  return {
    state,
    actedFor,
    asked,
    principal,
    listener: () => {
      const [listener] = listeners
      if (listener === undefined) throw new Error('nothing watches')
      return listener
    },
    stopped: () => stopped,
    principals: {
      async actingFor(_login: unknown, tenant: string) {
        actedFor.push(tenant)
        if (state.login === 'throws') throw new Error('the identity is gone')
        return state.login === 'acting' ? { ok: principal } : { refused: state.login }
      },
    },
    definitions: () => undefined,
    loops: () => (state.present ? loops : undefined),
  }
}
