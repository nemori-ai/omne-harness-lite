// @module-tag slow
import { createRequire, syncBuiltinESMExports } from 'node:module'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { chmod, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import {
  onReleaseTree,
  toolCallsByRequest,
  toolResults,
  toolLedger,
  toolCallFacts,
} from '../support/release-tree.ts'
import { registered, run, sessionIn, saveGuidanceEvidence } from '../support/workspace-guidance.ts'

type Files = typeof import('node:fs/promises')

/** Once the batch has put the first file in place and noted it, its directory takes no change any more. */
function stopAfterFirst(first: string, second: string) {
  const files = createRequire(import.meta.url)('node:fs/promises') as Files
  const original = files.rename
  const noted: { receipts: readonly string[]; firstByThen: string }[] = []
  const batches = new Set<string>()
  const { open, link } = files
  // The file itself, or the name beside it that is to take its place: which comes first is up to the system.
  let tries = 0
  const count = (path: unknown) => {
    const isHeld = /^\/(?:\.vol|proc\/self\/fd)\//u.test(String(path))
    if (noted.length > 0 && isHeld && String(path).endsWith(basename(second))) tries++
  }
  files.open = async (path, ...rest) => {
    count(path)
    return open(path, ...rest)
  }
  files.link = async (from, to) => {
    count(from)
    return link(from, to)
  }
  files.rename = async (from, to) => {
    await original(from, to)
    if (!/\/batches\/.+\.json$/u.test(String(to))) return
    batches.add(String(to))
    const { state, receipts } = JSON.parse(await readFile(String(to), 'utf8')) as {
      state: string
      receipts: readonly string[]
    }
    if (state !== 'publishing' || receipts.length === 0) return
    noted.push({ receipts, firstByThen: await readFile(first, 'utf8') })
    await chmod(dirname(first), 0o555)
  }
  // Node's builtin live export also covers native ESM and dist imports.
  syncBuiltinESMExports()
  const restore = () => {
    files.rename = original
    files.open = open
    files.link = link
    syncBuiltinESMExports()
    chmodSync(dirname(first), 0o755)
  }
  onTestFinished(restore)
  return { noted, batches, restore, tries: () => tries }
}

function partialReceipt(text: string) {
  const [, changed, unsure] =
    /^Files patch: whether every file was changed \(changed: (.+?); not confirmed: (.+?)\) is not known\. /u.exec(
      text,
    ) ?? []
  if (!changed || !unsure) throw new Error('missing which files a partial batch changed: ' + text)
  return { changed, unsure }
}

it(
  'C2/C6 partial Files.patch keeps its original receipt on model wire and in Session with real partial disk effects',
  { tags: ['slow'], timeout: 360_000 },
  async ({ skip }) => {
    skip(process.platform === 'win32' || process.getuid?.() === 0, 'goes by permissions')
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'guidance-partial-wire-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const leaf = join(root, 'src', 'pay')
    mkdirSync(leaf, { recursive: true })
    mkdirSync(join(root, 'unvisited'))
    writeFileSync(join(root, 'AGENTS.md'), 'PARTIAL_ROOT_842')
    writeFileSync(join(root, 'src', 'AGENTS.md'), 'PARTIAL_PARENT_385')
    writeFileSync(join(leaf, 'AGENTS.md'), 'PARTIAL_LEAF_642')
    writeFileSync(join(root, 'unvisited', 'AGENTS.md'), 'UNVISITED_BRANCH_730')
    const first = join(leaf, 'first.txt'),
      second = join(leaf, 'second.txt')
    writeFileSync(first, 'original-one')
    writeFileSync(second, 'original-two')
    const fault = stopAfterFirst(first, second)
    const requests: { rawBody: string; path: string }[] = []
    const dialogue = toolCallsByRequest(() =>
      requests.length === 1
        ? [
            {
              id: 'partial-patch-once',
              tool: 'Files',
              arguments: JSON.stringify({
                command: 'patch',
                intent: 'edit both payment notes once',
                params: {
                  edits: [
                    {
                      path: 'src/pay/first.txt',
                      old_text: 'original-one',
                      new_text: 'published-one',
                    },
                    {
                      path: 'src/pay/second.txt',
                      old_text: 'original-two',
                      new_text: 'published-two',
                    },
                  ],
                },
              }),
            },
          ]
        : [],
    )
    try {
      await onReleaseTree(
        {
          permission: 'bypass-permissions',
          extraHistoryKinds: ['message.system_reminder', 'call.execution-fact'],
          script: request => {
            requests.push({ rawBody: request.rawBody, path: request.path })
            return dialogue(request)
          },
        },
        async tree => {
          const selected = await registered(tree, root)
          const entries = await run(tree, await sessionIn(tree, selected))
          const disk = { first: readFileSync(first, 'utf8'), second: readFileSync(second, 'utf8') }
          expect(disk).toEqual({ first: 'published-one', second: 'original-two' })
          expect(fault.noted).toEqual([{ receipts: [first], firstByThen: 'published-one' }])
          const [batch = '', ...others] = fault.batches
          expect(others).toEqual([])
          // Neither met by another's change nor done: as far as the batch knows it is still under way.
          expect(JSON.parse(readFileSync(batch, 'utf8'))).toMatchObject({
            state: 'publishing',
            receipts: [first],
          })
          expect(fault.tries()).toBeGreaterThan(0)
          const originalResults = toolResults(entries).filter(text =>
            text.includes('whether every file was changed'),
          )
          expect(originalResults).toHaveLength(1)
          const original = partialReceipt(originalResults[0]!)
          expect(original.changed).toContain('first.txt')
          expect(original.changed).not.toContain('second.txt')
          expect(original.unsure).toContain('second.txt')
          expect(requests).toHaveLength(2)
          // rawBody is the actual HTTP request, not the gateway's reading of the conversation.
          const wire = JSON.parse(requests[1]!.rawBody) as {
            messages: {
              content: string | { type: string; tool_use_id?: string; content?: unknown }[]
            }[]
          }
          const outputs = wire.messages
            .flatMap(({ content }) => (typeof content === 'string' ? [] : content))
            .filter(part => part.type === 'tool_result')
          expect(outputs).toMatchObject([
            {
              tool_use_id: 'partial-patch-once',
              content: originalResults[0]!.split('\n').map(text => ({ type: 'text', text })),
            },
          ])
          expect(requests[0]!.rawBody).not.toMatch(
            /PARTIAL_PARENT_385|PARTIAL_LEAF_642|UNVISITED_BRANCH_730/u,
          )
          for (const marker of ['PARTIAL_ROOT_842', 'PARTIAL_PARENT_385', 'PARTIAL_LEAF_642'])
            expect(requests[1]!.rawBody.split(marker)).toHaveLength(2)
          expect(requests[1]!.rawBody).not.toContain('UNVISITED_BRANCH_730')
          const resultAt = entries.findIndex(entry => entry.kind === 'message.tool')
          const guidanceAt = entries.findIndex(
            entry =>
              entry.kind === 'message.system_reminder' &&
              JSON.stringify(entry.payload).includes('PARTIAL_LEAF_642'),
          )
          expect(resultAt).toBeGreaterThanOrEqual(0)
          expect(guidanceAt).toBeGreaterThan(resultAt)
          const executionFacts = entries.filter(entry => entry.kind === 'call.execution-fact')
          const visit = executionFacts.find(entry => {
            const { fact } = entry.payload as {
              fact?: { directoryVisits?: readonly { directories: readonly string[] }[] }
            }
            return fact?.directoryVisits?.some(each => each.directories.includes(leaf))
          })
          expect(visit?.payload).toMatchObject({
            fact: {
              kind: 'execution',
              directoryVisits: [
                { workspace: selected[1], instance: selected[3], directories: [leaf] },
              ],
            },
          })
          const ledger = toolLedger(tree.storageRoot)
          expect(ledger).toHaveLength(1)
          const originalCall = ledger[0]
          if (!originalCall) throw new Error('original patch call missing')
          expect(JSON.stringify(visit?.payload)).toContain(originalCall.call)
          expect(toolCallFacts(tree.storageRoot).get(originalCall.call)?.starts).toBe(1)
          // Original wire text, what the batch noted of itself, and observed disk bytes are independent evidence.
          saveGuidanceEvidence('partial-files-batch.json', {
            disk,
            wirePath: requests[1]!.path,
            wireRequest: requests[1]!.rawBody,
            sessionTool: originalResults[0],
            sessionToolEntries: entries.filter(entry => entry.kind === 'message.tool'),
            sessionExecutionFacts: executionFacts,
            originalCall: originalCall.call,
            wireTool: outputs[0]!.content,
            noted: fault.noted,
            batchCount: fault.batches.size,
          })
        },
      )
    } finally {
      fault.restore()
    }
  },
)
