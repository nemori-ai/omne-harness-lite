import { describe, expect, it, vi } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { createIndependentToolScope } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  ToolCallError,
  callFailureText,
  deriveDefinition,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import {
  attachWorkspaceSwitch,
  createSwitchWorkspaceAuthor,
  switchWorkspaceToolModule,
  workspaceSwitchOf,
  type BoundWorkspaceSwitch,
  type SwitchAnswer,
} from '@omne-harness/workspace-tools'

function scope() {
  const answer = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}
const json = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 65536,
    maxDepth: 8,
    maxItems: 64,
    maxMembers: 16,
    maxStringLength: 8192,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

function fixture(maximum = 65536) {
  const created = createSwitchWorkspaceAuthor(json({ resultMaxBytes: maximum }))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const registration = readToolRegistration(created.ok)
  if (registration?.kind !== 'function') throw new Error('function')
  const author = registration.operation.author
  if (author.kind !== 'ordinary') throw new Error('ordinary')
  const definition = deriveDefinition(
    {
      asset: { name: 'SwitchWorkspace', adoption: switchWorkspaceToolModule.executor },
      requiredCapabilities: [],
    },
    created.ok.facts,
  )
  const parse = (params: unknown) => {
    const text = JSON.stringify(params)
    return author.parameters.parse({ original: text, effective: text, complete: true })
  }
  async function run(params: unknown, bound?: BoundWorkspaceSwitch) {
    const parsed = parse(params)
    if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
    const execution = bound === undefined ? scope() : attachWorkspaceSwitch(scope(), bound)
    let value: unknown
    try {
      value = await author.executor.execute(parsed.ok, null, execution.context)
    } catch (error) {
      if (error instanceof ToolCallError) return callFailureText('SwitchWorkspace', error.failure)
      throw error
    }
    const checked = author.output.check({ arguments: parsed.ok, value })
    if ('failure' in checked) throw new Error(JSON.stringify(checked.failure))
    return String(checked.ok)
  }
  return { definition, parse, run, author }
}
const answering = (answer: SwitchAnswer) => {
  const asked = vi.fn(async () => answer)
  return { bound: { switch: asked } satisfies BoundWorkspaceSwitch, asked }
}

describe('the SwitchWorkspace declaration', () => {
  it('is one function with two optional fields, and says the change takes effect from the next step', () => {
    const { definition } = fixture()
    expect(judgeToolDefinition(definition)).toHaveProperty('ok')
    if (definition.kind !== 'function') throw new Error('function')
    expect(definition.name).toBe('SwitchWorkspace')
    const text = { type: 'string', minLength: 1, maxLength: 4096 }
    const descByPath = Object.fromEntries(
      definition.parameters.descriptions.map(each => [each.path, each.text]),
    )
    expect(definition.parameters.schema).toEqual(
      json({
        type: 'object',
        additionalProperties: false,
        properties: {
          directory: { ...text, description: descByPath['directory'] },
          workspace: { ...text, description: descByPath['workspace'] },
        },
      }),
    )
    expect(definition.parameters.descriptions.map(each => each.path)).toEqual([
      'directory',
      'workspace',
    ])
    for (const { text: described } of definition.parameters.descriptions)
      expect(described.length).toBeGreaterThan(20)
    expect(definition.description).toContain('takes effect from your next step')
    // What the model needs to use it is in its own description, not in a prompt that may outlive it.
    expect(definition.description).toContain('make the calls that need the new directory then')
    expect(definition.parameters.descriptions[0]?.text).toContain(
      'for example with git worktree add',
    )
    expect(definition).toMatchObject({
      backgroundAllowed: false,
      declarations: {
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    })
  })

  it.each([
    [{ directory: '/work/blog' }, { kind: 'directory', directory: '/work/blog' }],
    [{ workspace: 'wsp_1' }, { kind: 'workspace', workspace: 'wsp_1' }],
  ])('reads %j as one target', (params, target) => {
    expect(fixture().parse(params)).toEqual({ ok: target })
  })

  it.each([
    [{}],
    [{ directory: '/a', workspace: 'wsp_1' }],
    [{ none: true }],
    [{ directory: '/a', none: true }],
    [{ directory: '' }],
    [{ workspace: '' }],
    [{ directory: 7 }],
    [{ directory: '/a', instance: 'wsi_1' }],
    [{ directory: 'x'.repeat(4097) }],
  ])('refuses %j: exactly one well-formed target is a call', params => {
    expect(fixture().parse(params)).toMatchObject({ failure: { kind: 'invalid' } })
  })

  it('says how many targets a call takes when it was given none or several', () => {
    for (const params of [{}, { directory: '/a', workspace: 'wsp_1' }])
      expect(fixture().parse(params)).toEqual({
        failure: {
          kind: 'invalid',
          reason: 'arguments',
          problems: [
            {
              at: 'the arguments',
              got: expect.any(String),
              takes: 'give exactly one of directory, workspace',
            },
          ],
        },
      })
  })

  it('takes only resultMaxBytes as its construction', () => {
    for (const construction of [
      {},
      { resultMaxBytes: 15 },
      { resultMaxBytes: 64, other: 1 },
      { other: 64 },
      { resultMaxBytes: '64' },
      7,
    ])
      expect(createSwitchWorkspaceAuthor(json(construction))).toEqual({
        failure: {
          field: 'construction',
          reason: 'SwitchWorkspace takes only resultMaxBytes, at least 16',
        },
      })
    expect(createSwitchWorkspaceAuthor(json({ resultMaxBytes: 16 }))).toHaveProperty('ok')
  })
})

describe('a SwitchWorkspace call', () => {
  it('hands the target to the attached port, and says so without one', async () => {
    const { bound, asked } = answering({ kind: 'refused', reason: 'not-permitted' })
    await fixture().run({ directory: '/work/blog' }, bound)
    expect(asked.mock.calls).toEqual([[{ kind: 'directory', directory: '/work/blog' }]])
    expect(await fixture().run({ directory: '/a' })).toBe(
      'SwitchWorkspace did not run: switching the workspace is not set up for this session. Sending it again will not help. Instead: go on where you are, and tell the person.',
    )
  })

  it('takes the port away when the execution is finished', async () => {
    const attached = attachWorkspaceSwitch(
      scope(),
      answering({ kind: 'switched', directory: null, associated: false, unfinished: [], still: [] })
        .bound,
    )
    expect(workspaceSwitchOf(attached.context)).toBeDefined()
    await attached.finish({ kind: 'completed' } as never)
    expect(workspaceSwitchOf(attached.context)).toBeUndefined()
  })

  it.each<[SwitchAnswer, string]>([
    [
      { kind: 'switched', directory: '/work/feature', associated: true, unfinished: [], still: [] },
      'done SwitchWorkspace directory=/work/feature associated=yes\nThis takes effect from your next step. Calls already made in this step, and any made before it ends, still run in the directory they were given. What the workspace brings, such as a skill, a tool or an agent definition, is there from then on too.',
    ],
    [
      {
        kind: 'switched',
        directory: null,
        associated: false,
        unfinished: ['还有 3 个文件没合。'],
        still: ['Nothing can be written there.'],
      },
      'done SwitchWorkspace directory=unknown associated=no\nThis takes effect from your next step. Calls already made in this step, and any made before it ends, still run in the directory they were given. What the workspace brings, such as a skill, a tool or an agent definition, is there from then on too. Nothing can be written there. 还有 3 个文件没合。',
    ],
  ])('answers %j in words the model can act on', async (answer, text) => {
    expect(await fixture().run({ directory: '/a' }, answering(answer).bound)).toBe(text)
  })

  const DIRECTORY = { directory: '/work/x' }
  const WORKSPACE = { workspace: 'wsp_1' }
  it.each<[object, SwitchAnswer, string]>([
    [
      WORKSPACE,
      { kind: 'refused', reason: 'not-permitted' },
      'SwitchWorkspace did not run: one thing to correct. workspace: you have no such workspace or directory; workspace takes the id of a workspace (it starts with wsp_, an instance id is not one) and directory takes a path. A directory to attach beside the main one needs no switch: with DRB among your tools, adjust or create takes it by its path; you gave "wsp_1".',
    ],
    [
      WORKSPACE,
      { kind: 'refused', reason: 'no-instance' },
      'SwitchWorkspace did not run: one thing to correct. workspace: this workspace has no directory yet; give directory with one to work in; you gave "wsp_1".',
    ],
    [
      WORKSPACE,
      { kind: 'refused', reason: 'more-than-one-instance', choices: ['/a', '/b'] },
      'SwitchWorkspace did not run: one thing to correct. workspace: this workspace has several directories; give directory in its place, one of /a, /b; you gave "wsp_1".',
    ],
    [
      WORKSPACE,
      { kind: 'refused', reason: 'more-than-one-instance' },
      'SwitchWorkspace did not run: one thing to correct. workspace: this workspace has several directories; give directory in its place; you gave "wsp_1".',
    ],
    [
      DIRECTORY,
      { kind: 'refused', reason: 'not-registered' },
      'SwitchWorkspace did not run: one thing to correct. directory: it is an instance of no workspace of yours, and no single one could take it; only a person can register it, so ask the person to choose it for this session, or give another working copy of the repository of a workspace you can use, which needs no registering; you gave "/work/x".',
    ],
    [
      DIRECTORY,
      { kind: 'refused', reason: 'not-the-same-resource' },
      'SwitchWorkspace did not run: one thing to correct. directory: the workspace cannot take it; ask the person to add it as a workspace of its own; you gave "/work/x".',
    ],
    [
      DIRECTORY,
      { kind: 'refused', reason: 'instance-unavailable' },
      'SwitchWorkspace did not run: that directory cannot be worked in now. Sending it again will not help. Instead: choose another, or, with Shell among your tools, see whether it is there.',
    ],
    [
      DIRECTORY,
      {
        kind: 'refused',
        reason: 'only-a-person',
        said: { why: 'it is kept', next: 'ask the person' },
      },
      'SwitchWorkspace did not run: it is kept. Sending it again will not help. Instead: ask the person.',
    ],
    [
      DIRECTORY,
      { kind: 'refused', reason: 'shared', said: { why: 'x', next: 'y' } },
      'SwitchWorkspace did not run: this session works in a DRB that other sessions use too. Sending it again will not help. Instead: with DRB among your tools, derive with use and no title makes a copy for this session alone, then switch again; without it, ask the person.',
    ],
    [
      DIRECTORY,
      { kind: 'refused', reason: 'archived' },
      'SwitchWorkspace did not run: this session is archived. Sending it again will not help.',
    ],
    [
      DIRECTORY,
      { kind: 'refused', reason: 'frozen' },
      'SwitchWorkspace did not run: this session takes no changes now. Sending it again will not help. Instead: tell the person.',
    ],
    [
      DIRECTORY,
      { kind: 'refused', reason: 'not-found' },
      'SwitchWorkspace did not run: one thing to correct. directory: there is no such directory; create it first; you gave "/work/x".',
    ],
    [
      DIRECTORY,
      { kind: 'refused', reason: 'some-new-reason' },
      'SwitchWorkspace did not run: the workspace does not take this: some-new-reason. Sending it again will not help.',
    ],
    [
      DIRECTORY,
      { kind: 'half-done', associated: 'wsi_7', reason: 'store' },
      'SwitchWorkspace: the directory now belongs to the workspace, but the session was not switched (store). Send the same call again to finish; that it belongs there is not done twice.',
    ],
    [
      DIRECTORY,
      { kind: 'unavailable', diagnostic: 'store' },
      'SwitchWorkspace broke inside: the workspace cannot be switched now (store). This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      DIRECTORY,
      { kind: 'association-unknown' },
      'SwitchWorkspace: the session was not switched. Whether the directory now belongs to a workspace is not known. Send the same call again to finish; if it already belongs there, that is found and not done twice.',
    ],
    [
      DIRECTORY,
      { kind: 'unknown' },
      'SwitchWorkspace: whether the session was switched is not known. Look with the working directory named in your next step before you send it again.',
    ],
  ])('says of %j answered %j what to do', async (params, answer, text) => {
    expect(await fixture().run(params, answering(answer).bound)).toBe(text)
  })

  it('finishes the execution it wraps once, however often it is finished', async () => {
    const inner = scope()
    let finishes = 0
    const counted = {
      ...inner,
      finish: (exit: never) => {
        finishes += 1
        return inner.finish(exit)
      },
    }
    const attached = attachWorkspaceSwitch(
      counted as never,
      answering({ kind: 'refused', reason: 'x' }).bound,
    )
    expect(attached.limits).toBe(inner.limits)
    const exit = { kind: 'completed' } as never
    expect(await attached.finish(exit)).toEqual(await attached.finish(exit))
    expect(finishes).toBe(1)
  })

  it('checks, encodes and renders its result as bounded text and nothing else', () => {
    const { author } = fixture(8 + 8)
    const check = (value: unknown) =>
      author.output.check({ arguments: { kind: 'directory', directory: '/a' }, value })
    expect(check('x'.repeat(16))).toEqual({ ok: 'x'.repeat(16) })
    for (const value of ['x'.repeat(17), 7, null])
      expect(check(value)).toEqual({ failure: { reason: 'bounded-text-required' } })
    const encoded = author.codec.encode('切换')
    if ('failure' in encoded) throw new Error('encode')
    expect(author.codec.decode(encoded.ok)).toEqual({ ok: '切换' })
    expect(author.codec.encode(7)).toEqual({ failure: { reason: 'text-required' } })
    expect(author.codec.decode(new Uint8Array([0xff, 0xfe]))).toEqual({
      failure: { reason: 'invalid-utf8' },
    })
    expect(author.renderer.render('done')).toEqual({ ok: 'done' })
  })
})
