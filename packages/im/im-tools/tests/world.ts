import type { Exchange, ImExchanges, ImOutcome, Preview } from '@omne-harness/im-contract'
import { readJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  commandArguments,
  deriveDefinition,
  ToolCallError,
  type CallFailure,
} from '@omne-harness/tool-contract/provider'
import { attachIm, bindIm, createImAuthor, imToolModule, lendIm } from '../src/index.ts'

const limits = {
  maxBytes: 262_144,
  maxDepth: 16,
  maxItems: 1024,
  maxMembers: 64,
  maxStringLength: 65_536,
  maxNumberLength: 32,
}
export const json = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}
export function author() {
  const created = createImAuthor(json({ resultMaxBytes: 65_536 }))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const registration = readToolRegistration(created.ok)
  if (registration?.kind !== 'commands') throw new Error('commands')
  const asset = { name: 'IM', adoption: imToolModule.executor }
  const definition = deriveDefinition({ asset, requiredCapabilities: [] }, created.ok.facts)
  if (definition.kind !== 'commands') throw new Error('commands')
  return { registration, definition }
}

const AT = '2027-01-01T00:00:00.000Z'
export const TENANT = 't'
export const SESSION = 's-1'
export const exchangeOf = (more: Partial<Exchange> = {}): Exchange => ({
  id: 'slack/private/U1',
  account: 'slack',
  place: { id: 'D1', name: '小李', kind: 'private' },
  with: { id: 'U1', name: '小李' },
  topic: null,
  state: 'talking',
  why: null,
  home: { kind: 'work', session: SESSION },
  heard: 0,
  given: 0,
  batch: null,
  answered: 0,
  handing: null,
  noted: false,
  outsiders: false,
  onlyDrafts: false,
  introduced: true,
  sentAt: [],
  lastAt: AT,
  version: 1,
  ...more,
})
export const PREVIEW: Preview = {
  account: 'slack',
  exchange: null,
  to: '小李',
  outside: false,
  answers: null,
  text: '退货的数什么时候能给？\n（我是王宁的助理）',
}

type Plain = Readonly<{ execute(args: unknown, env: null, context: unknown): Promise<string> }>
export type Ended = Readonly<{ text: string }> | Readonly<{ failure: CallFailure }>

/** The tool as a call reaches it, over a register that says what the script tells it to. */
export function world() {
  const { registration, definition } = author()
  const asked: [string, ...unknown[]][] = []
  const script: Record<string, ImOutcome<unknown> | Error> = {
    people: { kind: 'done', value: { kind: 'read', people: [], groups: [] } },
    send: { kind: 'done', value: { exchange: exchangeOf(), fate: 'sent' } },
    follow: { kind: 'done', value: { exchange: exchangeOf(), fate: 'sent' } },
    answer: { kind: 'done', value: { exchange: exchangeOf(), fate: 'sent' } },
    mine: { kind: 'done', value: [] },
    finish: { kind: 'done', value: exchangeOf({ state: 'over' }) },
    preview: { kind: 'done', value: PREVIEW },
    look: { kind: 'done', value: { name: '看忙闲', text: '{"busy":[]}' } },
    previewLook: {
      kind: 'done',
      value: {
        key: 'slack/group/C1/look/abc',
        name: '看忙闲',
        to: '#华东',
        args: { calendar: 'mine', day: '2027-01-05' },
      },
    },
  }
  const im = new Proxy({} as ImExchanges, {
    get:
      (_target, name: string) =>
      async (...given: unknown[]) => {
        asked.push([name, ...given])
        const answer = script[name] ?? { kind: 'unavailable' }
        if (answer instanceof Error) throw answer
        return answer
      },
  })
  const caller = { tenant: TENANT, session: SESSION, isUp: true }
  const operationOf = (command: string) => {
    const operation = registration.operations.find(([name]) => name === command)?.[1]
    if (operation?.author.kind !== 'ordinary') throw new Error(command)
    return operation
  }
  function read(command: string, params: unknown) {
    const text = JSON.stringify({ command, params, intent: 'test' })
    const given = { original: text, effective: text, complete: true } as const
    const cut = commandArguments(definition, command, given)
    if ('failure' in cut) throw new Error(JSON.stringify(cut.failure))
    return operationOf(command).author.parameters.parse(cut.ok)
  }
  return {
    script,
    asked,
    caller,
    async run(command: string, params: unknown): Promise<Ended> {
      const parsed = read(command, params)
      if ('failure' in parsed) return { failure: parsed.failure as unknown as CallFailure }
      const context = { signal: new AbortController().signal }
      const bound = bindIm({
        tenant: TENANT,
        call: 'call-1',
        im: () => (caller.isUp ? im : undefined),
        context: async () => ({ tenant: caller.tenant, session: caller.session }),
      })
      attachIm({ context, limits: {}, finish: async () => {} } as never, bound)
      const executor = operationOf(command).author.executor as unknown as Plain
      try {
        return { text: await executor.execute(parsed.ok, null, context) }
      } catch (error) {
        if (error instanceof ToolCallError) return { failure: error.failure as CallFailure }
        throw error
      }
    },
    /** What the card of a call would be made of, as the host asks for it. */
    async card(command: string, params: unknown, isLent = true) {
      const parsed = read(command, params)
      if ('failure' in parsed) throw new Error('arguments')
      const { signal } = new AbortController()
      const takesBack = isLent
        ? lendIm(signal, {
            tenant: TENANT,
            im: () => im,
            session: async () => (caller.isUp ? SESSION : undefined),
          })
        : () => {}
      const { describeRelease, releaseTarget } = operationOf(command)
      const input = { principal: null, tenant: {} as never, arguments: parsed.ok, signal }
      const target = await releaseTarget?.(input)
      const described = await describeRelease?.(input).catch((error: Error) => error)
      takesBack()
      return { target, described }
    },
  }
}
