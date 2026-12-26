import { dirname, join } from 'node:path'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import {
  originRef,
  type EnvironmentFacilities,
  type EnvironmentLease,
} from '@omne-harness/execution-environment-contract'
import { createHostFiles, hostObjectToken } from '@omne-harness/execution-environment-host-local'
import { createIndependentToolScope, executeTool } from '@omne-harness/tool'
import type { FileContentDigest, ToolFileTouches } from '@omne-harness/tool-contract'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  callFailureText,
  markProgramCall,
  ToolCallError,
} from '@omne-harness/tool-contract/provider'
import { createFilesAuthor } from '@omne-harness/tool-definitions'
import { createAuthorEnvironment } from '../src/author-environment.ts'
import { fileTouchesOf } from '../src/file-touches.ts'
import { createSeenContents } from '../src/seen-contents.ts'
import { callId, principalA, tenantA } from './coordinator-values.ts'

const LIMITS = {
  resultMaxBytes: 65_536,
  publishMaxBytes: 65_536,
  openMaxBytes: 65_536,
  openVideoMaxBytes: 131_072,
  imageMaxWidth: 64,
  imageMaxHeight: 64,
  imageMaxDecodedBytes: 16_384,
  imageConcurrency: 1,
}
const author = createFilesAuthor({
  kind: 'object',
  entries: Object.entries(LIMITS).map(([key, value]) => ({
    key,
    value: { kind: 'number', lexeme: String(value) },
  })),
})
if ('failure' in author) throw new Error(JSON.stringify(author.failure))
const registration = readToolRegistration(author.ok)
if (registration?.kind !== 'commands') throw new Error('Files has commands')
const { operations } = registration

const parsed = workspaceCodec.parse('wsp_00000000000000000000000001')
if (!parsed.ok) throw new Error('invalid workspace')
const workspace = parsed.value

type Files = EnvironmentFacilities['files']
export type Around = (files: Files) => Files

async function run(environment: object, command: string, args: object, fromProgram: boolean) {
  const operation = operations.find(([name]) => name === command)?.[1]
  if (operation === undefined) throw new Error(command)
  const text = JSON.stringify(args)
  const read = operation.author.parameters.parse({
    original: text,
    effective: text,
    complete: true,
  })
  if ('failure' in read) throw new Error(JSON.stringify(read.failure))
  const limits = {
    authorBufferBytes: 65_536,
    authorBufferItems: 100,
    authorWaitHistoryBytes: 65_536,
    authorWaitHistoryItems: 100,
  }
  const { signal } = new AbortController()
  const scope = createIndependentToolScope({ limits, signal, process: null, waits: null })
  if ('failure' in scope) throw new Error(JSON.stringify(scope.failure))
  const { executor } = operation.author
  let failure: ToolCallError | undefined
  const told: typeof executor = {
    ...executor,
    execute: (...given) =>
      executor.execute(...given).catch((error: unknown) => {
        if (!(error instanceof ToolCallError)) throw error
        failure = error
        return callFailureText(command, error.failure)
      }),
  }
  const own = fromProgram ? markProgramCall(scope.ok) : scope.ok
  const answer = await executeTool(read.ok, told, environment, own)
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  const shown =
    typeof answer.ok === 'string' ? answer.ok : String(Reflect.get(answer.ok as object, 'text'))
  const data: unknown = failure ? undefined : Reflect.get(Object(answer.ok), 'data')
  return { text: shown, data, isDone: failure === undefined }
}

const ATTEMPTS = 3

/** A session at work in `root`: what each of its calls saw and did goes into its record, as a release puts it there. */
export function sessionIn(
  root: string,
  stateDirectory: string,
  { keptBytes = 1_000_000 }: Readonly<{ keptBytes?: number }> = {},
) {
  const record = new Map<string, FileContentDigest | null>()
  const contents = createSeenContents(keptBytes)
  const asked: string[] = []
  let isRecordRead = true
  const keyOf = (instance: string, path: string) => `${instance}/${path}`

  function take(touches: ToolFileTouches | undefined): void {
    for (const { instance, files } of touches?.instances ?? [])
      for (const touch of files)
        if (touch.kind === 'read' || touch.kind === 'written')
          record.set(
            keyOf(instance, touch.path),
            touch.kind === 'written' && touch.isPartlySeen ? null : touch.version,
          )
        else record.delete(keyOf(instance, touch.path))
  }

  async function call(
    command: string,
    args: object,
    {
      around = files => files,
      fromProgram = false,
      isAttached = true,
    }: Partial<Readonly<{ around: Around; fromProgram: boolean; isAttached: boolean }>> = {},
  ) {
    const scope = { read: root, write: root }
    const files = around(
      createHostFiles(scope, undefined, {
        tenant: tenantA,
        stateDirectory,
        retainedBytes: 1_000_000,
        keepMs: 1_000_000,
      }),
    )
    const lease = {
      placement: { binding: { kind: 'host_machine' } },
      facility: (key: string) => (key === 'files' ? files : undefined),
    } as unknown as EnvironmentLease
    const attached = { path: root, workspace: { id: workspace, instance: 'wsi_1', root } }
    const environment = createAuthorEnvironment({
      access: { principal: principalA, tenant: tenantA, call: callId('files-call') },
      origin: originRef('test'),
      lease,
      naming: {
        name: async ({ role, path }) =>
          succeed(await hostObjectToken(role === 'object' ? path : dirname(path))),
      },
      facts: { system: 'test', release: 't', architecture: 'x', facilities: ['files'] },
      media: () => undefined,
      observe: { files: true },
      seenFiles: {
        contents: contents.inTenant('tenant'),
        source: {
          attempts: ATTEMPTS,
          keptBytes,
          async lastSeen({ instance, path }) {
            asked.push(path)
            if (!isRecordRead) throw new Error('the record cannot be read')
            return record.get(keyOf(instance, path)) ?? null
          },
        },
      },
      directory: { path: root, roots: isAttached ? [attached] : [], files: scope },
    })
    const answer = await run(environment, command, args, fromProgram)
    const touches = fileTouchesOf(environment)
    take(touches)
    return { ...answer, touches }
  }

  return {
    call,
    asked,
    at: (path: string) => join(root, path),
    recordNotRead: () => void (isRecordRead = false),
  }
}
