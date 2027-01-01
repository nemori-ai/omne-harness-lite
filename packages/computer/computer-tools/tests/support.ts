import { Desktop, type Exclusion } from '@omne-harness/computer'
import {
  appFacts,
  scriptedActing,
  scriptedDesktop,
  scriptedEyes,
  seen,
  type ScriptedApp,
} from '@omne-harness/computer/testing'
import {
  releaseKeyOf,
  type Answer,
  type AppDirectory,
  type DesktopFacility,
} from '@omne-harness/computer-contract'
import type { FacilityResult } from '@omne-harness/execution-environment-contract'
import { writeJsonText } from '@omne-harness/json-text'
import { tenantCodec } from '@omne-harness/legal-identity'
import { createIndependentToolScope, executeTool } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import type { ToolResultData } from '@omne-harness/tool-contract'
import {
  callFailureText,
  markProgramCall,
  ToolCallError,
  segmentContextOf,
  type CallFailure,
  type ToolExecutionScope,
} from '@omne-harness/tool-contract/provider'
import { attachReleaseTarget } from '@omne-harness/tool-definitions'
import { succeed } from '@omne-harness/operation-result'
import type { CardWaits } from '@omne-harness/tool-definitions/authoring'
import {
  attachComputerCall,
  computerToolModule,
  type ComputerAuthorEnvironment,
} from '../src/index.ts'

const parsed = tenantCodec.parse(
  JSON.stringify({
    organization: 'org_0123456789abcdefghjkmnpqrs',
    account: 'acc_0123456789abcdefghjkmnpqrs',
  }),
)
if (!parsed.ok) throw new Error('invalid fixture tenant')
export const TENANT = parsed.value

export const notes = (): ScriptedApp => ({
  facts: appFacts('Notes'),
  run: 'notes#1',
  windows: [
    {
      id: '7',
      title: 'Plan',
      elements: [seen('a', 'heading', 'Plan'), seen('b', 'field', 'City', 'Lisbon')],
    },
  ],
})

export function made() {
  const author = computerToolModule.createAuthor({
    kind: 'object',
    entries: [
      { key: 'resultMaxBytes', value: { kind: 'number', lexeme: '20000' } },
      { key: 'captureMaxLongSide', value: { kind: 'number', lexeme: '1200' } },
    ],
  })
  if ('failure' in author) throw new Error(JSON.stringify(author.failure))
  return author.ok
}

type Scope = Parameters<typeof attachComputerCall>[0]

/** A command, and what its own reader makes of the arguments. */
export function readCall(command: string, params: Readonly<Record<string, unknown>>) {
  const registration = readToolRegistration(made())
  if (registration?.kind !== 'commands') throw new Error('Expected commands')
  const operation = registration.operations.find(([name]) => name === command)![1]
  const text = JSON.stringify(params)
  const given = { original: text, effective: text, complete: true } as const
  return { operation, args: operation.author.parameters.parse(given) }
}

export function world(apps: ScriptedApp[] = [notes()]) {
  const paper = scriptedDesktop(apps)
  const acting = scriptedActing(paper)
  const listed: Exclusion[] = []
  const desktop = new Desktop({
    eyes: scriptedEyes(paper),
    ...acting,
    owner: async () => 'mine',
    given: listed,
    tenant: { changes: async () => [], denied: async () => [] },
    now: () => '2026-01-01T00:00:00Z',
    mark: 'm',
  })
  const stored: Uint8Array[] = []
  const waits: { now: CardWaits } = { now: 'yes' }
  const given = async <T>(
    answer: Answer<T> | Promise<Answer<T>>,
  ): Promise<FacilityResult<Answer<T>>> => ({
    kind: 'done',
    requestId: 'r',
    value: await answer,
  })
  const facility: { [K in keyof DesktopFacility<unknown>]: (input: never) => unknown } = {
    apps: () => given(desktop.apps('mine')),
    open: input => given(desktop.open('mine', 's', input)),
    find: input => given(desktop.find('mine', 's', input)),
    read: input => given(desktop.read('mine', 's', input)),
    shot: input => given(desktop.shot('mine', 's', input)),
    act: input => given(desktop.act('mine', 's', input)),
    give: input => given(desktop.give('mine', 's', input)),
    takeBack: input => given(desktop.takeBack('mine', 's', input)),
    stop: () => given(desktop.stop('mine', 's')),
    guide: ({ permissions }: never) => given(desktop.guide('mine', permissions)),
    done: ({ window }: never) => given(desktop.done('mine', 's', window)),
  }
  const environment = {
    device: () => facility,
    media: {
      async put({ bytes }: { bytes: Uint8Array }) {
        stored.push(bytes)
        return succeed({
          ref: {
            storage: 'media',
            key: `k${String(stored.length)}`,
            mediaType: 'image/png',
            bytes: String(bytes.length),
            digest: `sha256:${'0'.repeat(64)}`,
          },
          facts: { kind: 'image', widthPixels: 2, heightPixels: 1 },
        })
      },
    },
  } as unknown as ComputerAuthorEnvironment
  const directory: AppDirectory = {
    identify: (_tenant, app, window) => desktop.identify('mine', app, window),
    names: (_tenant, window, elements) => desktop.names('mine', window, elements),
  }

  /** Runs one command as a session would, after its release; `answers` is what the person says to a card. */
  async function call(
    command: string,
    params: Readonly<Record<string, unknown>> = {},
    {
      answers,
      canAsk = true,
      signal = new AbortController().signal,
      program = false,
      meanwhile = async () => {},
    }: Readonly<{
      answers?: string
      canAsk?: boolean
      signal?: AbortSignal
      program?: boolean
      /** While the card waits. */
      meanwhile?: () => Promise<void>
    }> = {},
  ) {
    const { operation, args } = readCall(command, params)
    if ('failure' in args) {
      const { problems } = args.failure
      if (problems === undefined) throw new Error(JSON.stringify(args.failure))
      return failed(command, { kind: 'invalid', problems })
    }
    const fresh = createIndependentToolScope({
      limits: {
        authorBufferBytes: 65536,
        authorBufferItems: 100,
        authorWaitHistoryBytes: 65536,
        authorWaitHistoryItems: 100,
      },
      signal,
      process: null,
      waits: null,
    })
    if ('failure' in fresh) throw new Error(JSON.stringify(fresh.failure))
    let scope: ToolExecutionScope = attachComputerCall(fresh.ok as Scope, {
      personAnswers: async () => (canAsk ? 'can-ask' : 'cannot-ask'),
      token: 'call-7',
      cardWaits: async () => waits.now,
      returnAfterMs: async () => 30 * 60_000,
    })
    if (typeof params['app'] === 'string') {
      const window = typeof params['window'] === 'string' ? params['window'] : null
      const app = await directory.identify(TENANT, params['app'], window)
      if (app.kind === 'given')
        scope = attachReleaseTarget(
          scope,
          releaseKeyOf({ app: app.value.key, site: app.value.site }),
        )
    }
    if (program) scope = markProgramCall(scope)
    if (operation.segments === null) {
      const { executor } = operation.author
      if (!('execute' in executor)) throw new Error('Expected a command that runs at once')
      let named: CallFailure | undefined
      const execute: typeof executor.execute = (...given) =>
        executor.execute(...given).catch((error: unknown) => {
          if (error instanceof ToolCallError) named = error.failure
          throw error
        })
      const answer = await executeTool(args.ok, { execute }, environment, scope)
      if (named !== undefined) return failed(command, named)
      if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
      if (typeof answer.ok === 'object' && answer.ok !== null && 'content' in answer.ok)
        return { ...shownIn(answer.ok), card: null }
      return {
        text: String(
          typeof answer.ok === 'string' ? answer.ok : Reflect.get(Object(answer.ok), 'text'),
        ),
        picture: false,
        data: Reflect.get(Object(answer.ok), 'data') as unknown,
        card: null,
      }
    }
    const context = segmentContextOf(scope.context)
    let segment = await operation.segments.initial(args.ok, environment, context)
    let card: unknown = null
    if ('ok' in segment && segment.ok.kind === 'suspended') {
      card = segment.ok.wait.request
      await meanwhile()
      if (answers === undefined) return { text: '', picture: false, data: undefined, card }
      segment = await operation.segments.resume(
        { checkpoint: segment.ok.state, response: personSays(answers, card) },
        environment,
        context,
      )
    }
    if ('failure' in segment) return { ...failed(command, segment.failure), card }
    if (segment.ok.kind !== 'completed') throw new Error('Expected a result')
    const { value } = segment.ok
    return typeof value === 'string'
      ? { text: value, picture: false, data: undefined, card }
      : { ...shownIn(value), card }
  }
  return {
    paper,
    facility,
    hands: acting.hands,
    guard: acting.guard,
    desktop,
    listed,
    directory,
    stored,
    waits,
    account: acting.account,
    call,
  }
}

function shownIn(result: unknown) {
  const { content, data } = result as {
    content: readonly { kind: string; text?: string }[]
    data: ToolResultData
  }
  return {
    text: content.find(block => block.kind === 'text')!.text!,
    picture: content.some(block => block.kind === 'image'),
    data: data.kind === 'json' ? (JSON.parse(writeJsonText(data.value)) as unknown) : data,
  }
}

const failed = (command: string, failure: CallFailure) => ({
  text: callFailureText(`Computer ${command}`, failure),
  picture: false,
  data: undefined,
  failure,
  card: null,
})

const personSays = (optionId: string, card: unknown) => {
  const { questions } = JSON.parse(writeJsonText(card as never)) as {
    questions: readonly [{ cardId: string }]
  }
  const { cardId } = questions[0]
  return { kind: 'answer', value: { answers: [{ cardId, kind: 'selection', optionId }] } } as never
}
