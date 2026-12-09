import type { ContentBlock } from '@omne-harness/content-block'
import { fail, type Outcome } from '@omne-harness/operation-result'
import type { ToolDefiniteFailure, ToolFailure, ToolRuntime } from '@omne-harness/tool-contract'
import { scriptedMethod, type In, type Out, type Script, type ScriptOf } from './script.ts'

type Runtime<P> = ToolRuntime<P, ContentBlock>
type Observe<P> = Runtime<P>['observation']['observe']
type FrameOf<P> = ReturnType<Observe<P>> extends AsyncIterable<infer F> ? F : never

export type ScriptedToolRuntime<P> = Readonly<{
  port: Runtime<P>
  invoke: ScriptOf<Runtime<P>['invoke']>
  placing: ScriptOf<NonNullable<Runtime<P>['placing']>>
  inspect: ScriptOf<Runtime<P>['inspect']>
  queries: Readonly<{ [K in keyof Runtime<P>['queries']]: ScriptOf<Runtime<P>['queries'][K]> }>
  commands: Readonly<{ [K in keyof Runtime<P>['commands']]: ScriptOf<Runtime<P>['commands'][K]> }>
  instances: Readonly<{ current: ScriptOf<Runtime<P>['instances']['current']> }>
  observation: Readonly<{ observe: Script<In<Observe<P>>, AsyncIterable<FrameOf<P>>> }>
  content: Readonly<{ [K in keyof Runtime<P>['content']]: ScriptOf<Runtime<P>['content'][K]> }>
  body: Readonly<{ read: ScriptOf<Runtime<P>['body']['read']> }>
  catalog: Readonly<{ [K in keyof Runtime<P>['catalog']]: ScriptOf<Runtime<P>['catalog'][K]> }>
}>

const OWNER = 'toolRuntime'

function unscripted(): ToolDefiniteFailure {
  return { kind: 'unavailable', dependency: OWNER, diagnostic: `${OWNER} has no scripted answer` }
}

function failing(): () => Outcome<never, ToolFailure> {
  return () => fail(unscripted())
}

function deferred<T>(answer: Promise<AsyncIterable<T>>): AsyncIterable<T> {
  return {
    async *[Symbol.asyncIterator]() {
      yield* await answer
    },
  }
}

function rejecting(): () => Readonly<{ kind: 'rejected'; failure: ToolDefiniteFailure }> {
  return () => ({ kind: 'rejected', failure: unscripted() })
}

export function createScriptedToolRuntime<P>(): ScriptedToolRuntime<P> {
  type R = Runtime<P>
  const invoke = scriptedMethod<In<R['invoke']>, Out<R['invoke']>>(rejecting())
  type Placing = NonNullable<R['placing']>
  const placing = scriptedMethod<In<Placing>, Out<Placing>>(() => undefined)
  const inspect = scriptedMethod<In<R['inspect']>, Out<R['inspect']>>(failing())
  const lookup = scriptedMethod<In<R['queries']['lookup']>, Out<R['queries']['lookup']>>(failing())
  const contact = scriptedMethod<In<R['queries']['contact']>, Out<R['queries']['contact']>>(
    failing(),
  )
  const queryOperation = scriptedMethod<
    In<R['queries']['queryOperation']>,
    Out<R['queries']['queryOperation']>
  >(failing())
  const readProcess = scriptedMethod<
    In<R['queries']['readProcess']>,
    Out<R['queries']['readProcess']>
  >(failing())
  const readWait = scriptedMethod<In<R['queries']['readWait']>, Out<R['queries']['readWait']>>(
    failing(),
  )
  const readDiagnostics = scriptedMethod<
    In<R['queries']['readDiagnostics']>,
    Out<R['queries']['readDiagnostics']>
  >(failing())
  const readResult = scriptedMethod<
    In<R['queries']['readResult']>,
    Out<R['queries']['readResult']>
  >(failing())
  const account = scriptedMethod<In<R['queries']['account']>, Out<R['queries']['account']>>(
    failing(),
  )
  const readOutput = scriptedMethod<
    In<R['queries']['readOutput']>,
    Out<R['queries']['readOutput']>
  >(failing())
  const control = scriptedMethod<In<R['commands']['control']>, Out<R['commands']['control']>>(
    rejecting(),
  )
  const releaseDelivery = scriptedMethod<
    In<R['commands']['releaseDelivery']>,
    Out<R['commands']['releaseDelivery']>
  >(rejecting())
  const current = scriptedMethod<In<R['instances']['current']>, Out<R['instances']['current']>>(
    failing(),
  )
  const observe = scriptedMethod<In<Observe<P>>, AsyncIterable<FrameOf<P>>>(() =>
    (async function* (): AsyncGenerator<FrameOf<P>> {
      yield { kind: 'ended', reason: 'unavailable' }
    })(),
  )
  const read = scriptedMethod<In<R['content']['read']>, Out<R['content']['read']>>(failing())
  const bodyRead = scriptedMethod<In<R['body']['read']>, Out<R['body']['read']>>(failing())
  const catalogInspect = scriptedMethod<In<R['catalog']['inspect']>, Out<R['catalog']['inspect']>>(
    failing(),
  )
  const catalogInspectEach = scriptedMethod<
    In<R['catalog']['inspectEach']>,
    Out<R['catalog']['inspectEach']>
  >(failing())
  const usage = scriptedMethod<In<R['catalog']['usage']>, Out<R['catalog']['usage']>>(failing())
  const search = scriptedMethod<In<R['catalog']['search']>, Out<R['catalog']['search']>>(failing())

  return {
    port: {
      invoke: invoke.call,
      placing: placing.call,
      inspect: inspect.call,
      queries: {
        lookup: lookup.call,
        contact: contact.call,
        queryOperation: queryOperation.call,
        readProcess: readProcess.call,
        readWait: readWait.call,
        readDiagnostics: readDiagnostics.call,
        readResult: readResult.call,
        account: account.call,
        readOutput: readOutput.call,
      },
      commands: { control: control.call, releaseDelivery: releaseDelivery.call },
      instances: { current: current.call },
      observation: { observe: input => deferred(observe.call(input)) },
      content: { read: read.call },
      body: { read: bodyRead.call },
      catalog: {
        inspect: catalogInspect.call,
        inspectEach: catalogInspectEach.call,
        usage: usage.call,
        search: search.call,
      },
    },
    invoke: invoke.script,
    placing: placing.script,
    inspect: inspect.script,
    queries: {
      lookup: lookup.script,
      contact: contact.script,
      queryOperation: queryOperation.script,
      readProcess: readProcess.script,
      readWait: readWait.script,
      readDiagnostics: readDiagnostics.script,
      readResult: readResult.script,
      account: account.script,
      readOutput: readOutput.script,
    },
    commands: { control: control.script, releaseDelivery: releaseDelivery.script },
    instances: { current: current.script },
    observation: { observe: observe.script },
    content: { read: read.script },
    body: { read: bodyRead.script },
    catalog: {
      inspect: catalogInspect.script,
      inspectEach: catalogInspectEach.script,
      usage: usage.script,
      search: search.script,
    },
  }
}
