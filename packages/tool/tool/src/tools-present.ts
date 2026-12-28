import type { Access } from '@omne-harness/tool-contract'
import { formatKeyValue, formatSuccess, formatUsage } from '@omne-harness/unix-format'
import type { ToolsAccess, ToolsOptions, ToolsReadRuntime } from './tools.ts'
import { createToolsBodyReader } from './tools-body.ts'
import { callableRead, protocol, type ReadArguments } from './tools-protocol.ts'
import {
  bounded,
  budgetFailure,
  failureResult,
  message,
  section,
  type MessageResult,
} from './tools-results.ts'

const callText = (params: ReadArguments) =>
  `Tools {"command": "read_result", "params": ${JSON.stringify(params)}}`

type LoadedPage = {
  terminal: { kind: string }
  actualTerminal?: { kind: string } | null
  relation: string
  value: Pick<MessageResult, 'content' | 'attachments' | 'original' | 'brief' | 'resultView'>
}

function isSimpleCompletedPage(page: LoadedPage): boolean {
  return (
    page.terminal.kind === 'completed' &&
    (page.actualTerminal ?? null) === null &&
    page.relation === 'original' &&
    page.value.content.length > 0 &&
    page.value.content.every(block => block.kind === 'text')
  )
}

function quietResult(
  page: LoadedPage,
  next: string | null,
  original: string,
  attachments: readonly string[],
  reference: string,
): MessageResult | null {
  if (!isSimpleCompletedPage(page)) return null
  if (next !== null || original !== 'none' || attachments.length > 0) return null
  return {
    content: [...page.value.content, ...message(formatKeyValue({ reference })).content],
    data: { kind: 'none' },
    original: { kind: 'none' },
    attachments: page.value.attachments,
  }
}

function withinResultBudget(
  allowed: (ref: string) => boolean,
  callable: (value: ReadArguments) => boolean,
  reference: string,
  next: string | null,
  attachments: readonly string[],
  original: string,
): boolean {
  const allRefs = [reference, ...attachments]
  if (next !== null) allRefs.push(next)
  if (original !== 'none') allRefs.push(original)
  if (!allRefs.every(allowed)) return false
  if (!callable({ kind: 'result', reference, after: null })) return false
  if (next !== null && !callable({ kind: 'result', reference, after: next })) return false
  if (attachments.some(item => !callable({ kind: 'attachment', reference: item, after: null })))
    return false
  return original === 'none' || callable({ kind: 'body', reference: original, after: null })
}

function verboseResultMessage(
  page: LoadedPage,
  reference: string,
  next: string | null,
  attachments: readonly string[],
  original: string,
): MessageResult {
  const state = formatKeyValue({
    reading: 'success',
    sourceTerminal: page.terminal.kind,
    sourceActualTerminal: page.actualTerminal?.kind ?? 'none',
    relation: page.relation,
    content: next === null ? 'end' : 'more',
    original: original === 'none' ? 'none' : 'offloaded; text unread',
    reference,
    next: next ?? 'null',
  })
  const instruction =
    next === null
      ? 'Content traversal ended. Read bodyReference with kind=body for offloaded text. Attachments use kind=attachment.'
      : `Next page: ${callText({ kind: 'result', reference, after: next })}`
  const files = attachments
    .map((attachment, index) =>
      formatKeyValue({ attachment: String(index), reference: attachment }),
    )
    .join('\n')
  const offloadedLines =
    original === 'none'
      ? []
      : [
          formatKeyValue({ bodyReference: original }),
          `If the preview lacks what you need, read offloaded text: ${callText({ kind: 'body', reference: original, after: null })}`,
        ]
  return message(
    [formatSuccess('result read'), section('Status', state), instruction, files, ...offloadedLines]
      .filter(Boolean)
      .join('\n'),
    page.value.content,
    page.value.attachments,
  )
}

export function createToolsPresenter<P>(runtime: ToolsReadRuntime<P>, options: ToolsOptions) {
  const refs = protocol(options.arguments)
  const readBody = createToolsBodyReader(runtime, options)
  const callable = (value: ReadArguments) => callableRead(value, options.arguments)
  const finish = (value: MessageResult) => bounded(value, options)
  const error = (failure: Parameters<typeof failureResult>[0]) => finish(failureResult(failure))
  async function resultPage(
    access: ToolsAccess<P>,
    after: string | null,
    allowQuiet = false,
  ): Promise<MessageResult> {
    const response = await runtime.queries.readResult({ ...access, after })
    if ('failure' in response) return error(response.failure)
    const page = response.ok
    if (page.result !== access.result)
      return error({ kind: 'invalid', field: 'result', reason: 'another-version' })
    const reference = refs.result(access)
    const next = page.next === null ? null : refs.cursor('result', reference, page.next)
    const attachments = page.value.attachments.map((_, index) => refs.attachment(reference, index))
    const original =
      page.value.original.kind === 'none'
        ? 'none'
        : refs.body({ ...access, bodyId: page.value.original.bodyId })
    if (!withinResultBudget(refs.allowed, callable, reference, next, attachments, original))
      return error(budgetFailure())
    const quiet = allowQuiet ? quietResult(page, next, original, attachments, reference) : null
    const shown = quiet ?? verboseResultMessage(page, reference, next, attachments, original)
    const { brief, resultView } = page.value
    return finish({
      ...shown,
      ...(brief === undefined ? {} : { brief }),
      ...(resultView === undefined ? {} : { resultView }),
    })
  }
  async function read(argumentsValue: ReadArguments, access: Access<P>): Promise<MessageResult> {
    const after = refs.after(argumentsValue)
    if ('failure' in after) return error(after.failure)
    if (argumentsValue.kind === 'body') return readBody(argumentsValue, access, after.ok)
    if (argumentsValue.kind === 'result') {
      const source = refs.readResult(argumentsValue.reference)
      return 'failure' in source
        ? error(source.failure)
        : resultPage({ ...access, ...source.ok }, after.ok)
    }
    const decoded = refs.readAttachment(argumentsValue.reference)
    if ('failure' in decoded) return error(decoded.failure)
    const { source, selector } = decoded.ok
    const first = await runtime.queries.readResult({ ...access, ...source, after: null })
    if ('failure' in first) return error(first.failure)
    if (first.ok.result !== source.result)
      return error({ kind: 'invalid', field: 'result', reason: 'another-version' })
    const attachment = first.ok.value.attachments[selector]
    if (attachment === undefined)
      return error({ kind: 'invalid', field: 'reference', reason: 'attachment-selector' })
    const response = await runtime.content.read({
      ...access,
      ...source,
      attachment,
      after: after.ok,
      maxBytes: options.contentPageBytes,
    })
    if ('failure' in response) return error(response.failure)
    const page = response.ok
    const next =
      page.next === null ? null : refs.cursor('attachment', argumentsValue.reference, page.next)
    if (next !== null && (!refs.allowed(next) || !callable({ ...argumentsValue, after: next })))
      return error(budgetFailure())
    return finish(
      message(
        [
          formatSuccess('attachment read'),
          formatKeyValue({
            reading: 'success',
            sourceTerminal: first.ok.terminal.kind,
            sourceActualTerminal: first.ok.actualTerminal?.kind ?? 'none',
            relation: first.ok.relation,
            content: 'attachment bytes',
            original: first.ok.value.original.kind,
            reference: argumentsValue.reference,
            mediaType: page.attachment.mediaType,
            offset: page.offset,
            bytes: String(page.bytes.byteLength),
            encoding: 'base64',
            base64: Buffer.from(page.bytes).toString('base64'),
            next: next ?? 'null',
          }),
          next === null
            ? 'Attachment byte traversal ended.'
            : formatUsage(
                'Tools',
                'read_result',
                JSON.stringify({ ...argumentsValue, after: next }),
              ),
        ].join('\n'),
      ),
    )
  }
  return { resultPage, read }
}
