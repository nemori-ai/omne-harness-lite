import { readJsonText } from '@omne-harness/json-text'
import { succeed } from '@omne-harness/operation-result'
import { createIndependentToolScope } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  ToolCallError,
  callFailureText,
  commandArguments,
  deriveDefinition,
} from '@omne-harness/tool-contract/provider'
import { describe, expect, it } from 'vitest'
import {
  appViewToolModule,
  attachAppView,
  createAppViewAuthor,
  type AppViewSource,
  type LookAsked,
  type Looked,
  type NowAsked,
  type Nowed,
} from '@omne-harness/interface-tools'

/** This double is handed a product in one piece; pages are for publishing files. */
const piece = (bytes: Uint8Array | AsyncIterable<Uint8Array>): Uint8Array => {
  if (bytes instanceof Uint8Array) return bytes
  throw new Error('this double takes a product in one piece')
}

const ONE_PIXEL = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  each => each.charCodeAt(0),
)
const BUDGET = {
  imageMaxWidth: 4096,
  imageMaxHeight: 4096,
  imageMaxDecodedBytes: 1 << 26,
  imageConcurrency: 2,
}

function json(value: unknown) {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 65_536,
    maxDepth: 16,
    maxItems: 256,
    maxMembers: 64,
    maxStringLength: 4096,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

function tool(construction: object = { resultMaxBytes: 65_536, ...BUDGET }) {
  const created = createAppViewAuthor(json(construction))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const read = readToolRegistration(created.ok)
  if (read?.kind !== 'commands') throw new Error('commands')
  const definition = deriveDefinition(
    { asset: { name: 'AppView', adoption: appViewToolModule.executor }, requiredCapabilities: [] },
    created.ok.facts,
  )
  return { read, definition }
}

/** One call of AppView with the given answer of the application; what it asked and kept is recorded. */
async function call(
  params: unknown,
  answer: Looked,
  command: 'look' | 'inspect' | 'shot' | 'act' = 'look',
  nowAnswer: Nowed = { kind: 'client-absent' },
) {
  const { read, definition } = tool()
  const operation = read.operations.find(([name]) => name === command)?.[1]
  if (operation === undefined || operation.author.kind !== 'structured')
    throw new Error('structured')
  const text = JSON.stringify({ command, params })
  const cut = commandArguments(definition, command, {
    original: text,
    effective: text,
    complete: true,
  })
  if ('failure' in cut) return { failure: cut.failure, asked: [], kept: [] }
  const parsed = operation.author.parameters.parse(cut.ok)
  if ('failure' in parsed) return { failure: parsed.failure, asked: [], kept: [] }
  const asked: (LookAsked | NowAsked)[] = []
  const kept: string[] = []
  const source: AppViewSource = {
    async look(given) {
      asked.push(given)
      return answer
    },
    async now(given) {
      asked.push(given)
      return nowAnswer
    },
    media: {
      async put({ mediaType, bytes }) {
        kept.push(mediaType)
        return succeed({
          ref: {
            storage: 'media',
            key: `kept-${String(piece(bytes).byteLength)}`,
            mediaType,
            bytes: String(piece(bytes).byteLength),
            digest: `sha256:${'d'.repeat(64)}`,
          },
          facts: { kind: 'image', widthPixels: 1, heightPixels: 1 },
        })
      },
    },
  }
  const created = createIndependentToolScope({
    signal: new AbortController().signal,
    limits: {
      authorBufferBytes: 65_536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65_536,
      authorWaitHistoryItems: 100,
    },
    process: null,
    waits: null,
  })
  if ('failure' in created) throw new Error('scope')
  const { context } = attachAppView(created.ok, source)
  try {
    const result = await operation.author.executor.execute(parsed.ok as never, null, context)
    return { result, asked, kept }
  } catch (error) {
    if (!(error instanceof ToolCallError)) throw error
    return { said: callFailureText(`AppView ${command}`, error.failure), asked, kept }
  }
}

const textOf = (result: unknown) =>
  (result as { content: { kind: string; text?: string }[] }).content
    .filter(block => block.kind === 'text')
    .map(block => block.text)

describe('AppView look', () => {
  it('asks the application for the page in the mode, the defaults filled in, and keeps the picture as a product of the call', async () => {
    const image = { bytes: ONE_PIXEL, width: 1, height: 1 }
    const { result, asked, kept } = await call(
      { page: 'notes', theme: 'dark' },
      { kind: 'image', image },
    )
    expect(asked).toEqual([
      {
        page: 'notes',
        mode: {
          theme: 'dark',
          size: 'medium',
          look: { kind: 'built-in' },
          width: 1280,
          height: 800,
        },
      },
    ])
    expect(kept).toEqual(['image/png'])
    const content = (result as unknown as { content: readonly { kind: string }[] }).content
    expect(content.map(block => block.kind)).toEqual(['text', 'image'])
    expect(textOf(result)).toEqual([
      'done AppView look page="notes" theme=dark size=medium viewport=1280x800 image_pixels=1x1',
    ])
  })

  it('says the app is not open, and gives no picture, when no client of the tenant is there (IV-2)', async () => {
    const { said, kept } = await call({ page: 'notes' }, { kind: 'client-absent' })
    expect(kept).toEqual([])
    expect(said).toBe(
      'AppView look did not run: no desktop app of this tenant is open. First ask the person to open it. Then send the same call again.',
    )
  })

  it.each<[Looked, string]>([
    [
      { kind: 'cannot', reason: 'no-page' },
      'did not run: one thing to correct. page: no page has this id; with OmneExtensionPoints among your tools, show shell.pages lists them; you gave "nowhere".',
    ],
    [
      { kind: 'cannot', reason: 'no-skin' },
      'did not run: one thing to correct. skin: the app has no such look on now; leave it out for the built-in look; you gave "ink".',
    ],
    [
      { kind: 'cannot', reason: 'unsupported' },
      'did not run: the open app cannot do this: it is older than this command, or no window of it is in use. Sending it again will not help. Instead: ask the person to bring the app up, or to update it.',
    ],
    [
      { kind: 'unavailable', why: 'too-many' },
      'did not run: the app is asked for as many pictures as it takes at once. Nothing was done; send the same call again in a minute.',
    ],
    [
      { kind: 'unavailable', why: 'unbound' },
      'broke inside: the app cannot be asked now. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      { kind: 'unavailable', why: 'expired' },
      'broke inside: the app did not answer in time. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      { kind: 'unavailable', why: 'client-left' },
      'broke inside: the app was closed before it answered. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [{ kind: 'cancelled' }, 'was stopped before it had an answer.'],
  ])('passes on why the app could not draw it: %j', async (answer, text) => {
    const { said } = await call({ page: 'nowhere', skin: 'ink' }, answer)
    expect(said).toBe(`AppView look ${text}`)
  })

  it('says that a page never finished drawing, and what a second time means', async () => {
    const { said } = await call({ page: 'notes' }, { kind: 'cannot', reason: 'not-settled' })
    expect(said).toBe(
      'AppView look: the page did not finish drawing in time, so there is nothing to show. The same call may be sent again; when it ends so again, something on the page never finishes drawing.',
    )
  })

  it('does not ask the application for a mode out of bounds (IV-5)', async () => {
    const { said, asked } = await call({ page: 'notes', width: 100 }, { kind: 'client-absent' })
    expect(asked).toEqual([])
    expect(said).toBe(
      'AppView look did not run: one thing to correct. width: width takes 320 to 2560 and height 240 to 2560, whole pixels; you gave 100.',
    )
  })

  it('refuses a field it does not have, rather than dropping it', async () => {
    const answer = await call({ page: 'notes', zoom: 2 }, { kind: 'client-absent' })
    expect(answer).toHaveProperty('failure')
  })
})

const STRUCTURE = {
  page: 'weather',
  width: 1280,
  height: 800,
  parts: [
    {
      part: 'weather.page',
      text: '天气 晴',
      box: { x: 0, y: 0, w: 1280, h: 800 },
      visible: true,
      within: null,
    },
    {
      part: 'weather.card',
      text: '晴',
      box: { x: 10, y: 20, w: 300, h: 100 },
      visible: false,
      within: 0,
    },
  ],
  layers: [{ role: 'dialog', label: '禁用', text: '禁用整份？' }],
  more: 0,
} as const

describe('AppView inspect and shot: what the person sees now', () => {
  it('inspect asks for the structure, waits as told, and prints parts under their parents after what is open on top', async () => {
    const { result, asked } = await call(
      { wait_for: 'weather.card', wait_text: '晴' },
      { kind: 'client-absent' },
      'inspect',
      { kind: 'seen', structure: STRUCTURE, met: false },
    )
    expect(asked).toEqual([
      { want: 'structure', until: { part: 'weather.card', text: '晴', seconds: 5 } },
    ])
    expect(textOf(result)).toEqual([
      [
        'done AppView inspect wait_for="weather.card"',
        'waited 5 s for weather.card with "晴": it did not come; this is what was drawn then',
        'window 1280x800   page weather   2 parts',
        'open on top:',
        '  dialog "禁用"   "禁用整份？"',
        'parts:',
        '  weather.page   0,0 1280x800   "天气 晴"',
        '    weather.card   10,20 300x100   hidden   "晴"',
      ].join('\n'),
    ])
  })

  it('a page drawn in a part is listed under it with its text, its controls and why its script failed', async () => {
    const box = { x: 12, y: 30, w: 200, h: 20 }
    const framed = [
      {
        within: 1,
        label: '月供',
        answered: true,
        text: '每月 500',
        controls: [
          { name: '月份', role: 'slider', value: '24', box },
          { name: '重算', role: 'button', value: '', box },
        ],
        more: 2,
        faults: ['Error: no such series'],
      },
      { within: null, label: '', answered: false, text: '', controls: [], more: 0, faults: [] },
    ]
    const { result } = await call({}, { kind: 'client-absent' }, 'inspect', {
      kind: 'seen',
      structure: { ...STRUCTURE, layers: [], framed },
      met: true,
    })
    expect(textOf(result)[0]!.split('\n').slice(3)).toEqual([
      '  weather.page   0,0 1280x800   "天气 晴"',
      '    weather.card   10,20 300x100   hidden   "晴"',
      '      page drawn inside "月供"   "每月 500"   (act names its controls with the part above and control=<name>)',
      '        its script failed: Error: no such series',
      '        control "月份" slider = "24"   12,30 200x20',
      '        control "重算" button   12,30 200x20',
      '        … 2 more controls',
      '  page drawn inside   it did not answer, so what it shows is not known',
    ])
  })

  it('inspect prints at most 120 lines and says how many more parts there are', async () => {
    const parts = Array.from({ length: 300 }, (_, at) => ({
      part: `p.${String(at)}`,
      text: '',
      box: { x: 0, y: 0, w: 1, h: 1 },
      visible: true,
      within: null,
    }))
    const { result } = await call({}, { kind: 'client-absent' }, 'inspect', {
      kind: 'seen',
      structure: { ...STRUCTURE, parts, layers: [], more: 40 },
      met: true,
    })
    const lines = textOf(result)[0]!.split('\n')
    expect(lines).toHaveLength(121)
    expect(lines.at(-1)).toBe(
      '… 223 more lines: give part=<name> to read one part and what is in it',
    )
  })

  it('shot asks for a picture of one part and keeps it; a part not drawn is said', async () => {
    const image = { bytes: ONE_PIXEL, width: 1, height: 1 }
    const { result, asked, kept } = await call(
      { part: 'weather.map' },
      { kind: 'client-absent' },
      'shot',
      {
        kind: 'seen',
        structure: { ...STRUCTURE, parts: [] },
        image,
        met: true,
      },
    )
    expect(asked).toEqual([{ want: 'image', part: 'weather.map' }])
    expect(kept).toEqual(['image/png'])
    expect(textOf(result)).toEqual([
      'done AppView shot part="weather.map" image_pixels=1x1\nthere is no part "weather.map" drawn now: this is the whole window',
    ])
  })

  it('says what an app that cannot answer now means, and refuses a wait without what to wait for', async () => {
    const unsupported = await call({}, { kind: 'client-absent' }, 'inspect', {
      kind: 'cannot',
      reason: 'unsupported',
    })
    expect(unsupported.said).toContain('no window of it is in use')
    const bad = await call({ wait: 3 }, { kind: 'client-absent' }, 'shot')
    expect(bad.said).toBe(
      'AppView shot did not run: one thing to correct. wait_for: it is missing; wait_text and wait need it.',
    )
    expect(bad.asked).toEqual([])
  })
})

describe('AppView act: interface tryout (C209, IV-8, IV-9)', () => {
  const steps = [
    { do: 'type', part: 'reading.input', text: '沙丘' },
    { do: 'click', part: 'reading.add' },
  ]

  it('1. runs steps in the tenant plugin part and returns the post-action picture and structure', async () => {
    const image = { bytes: ONE_PIXEL, width: 1, height: 1, structure: STRUCTURE }
    const { result, asked, kept } = await call(
      { page: 'reading', steps },
      { kind: 'image', image },
      'act',
    )
    expect(asked).toEqual([
      {
        page: 'reading',
        mode: {
          theme: 'light',
          size: 'medium',
          look: { kind: 'built-in' },
          width: 1280,
          height: 800,
        },
        steps,
      },
    ])
    expect(kept).toEqual(['image/png'])
    expect(textOf(result)[0]).toContain(
      'done AppView act page="reading" theme=light size=medium viewport=1280x800 steps=2 image_pixels=1x1',
    )
    expect(textOf(result)[0]).toContain('weather.page   0,0 1280x800   "天气 晴"')
  })

  it('2. reports what an event handler threw while still returning the resulting picture and structure', async () => {
    const image = {
      bytes: ONE_PIXEL,
      width: 1,
      height: 1,
      structure: STRUCTURE,
      threw: 'Error: save blew up',
    }
    const { result, kept } = await call(
      { page: 'reading', steps: [{ do: 'click', part: 'reading.boom' }] },
      { kind: 'image', image },
      'act',
    )
    expect(kept).toEqual(['image/png'])
    const lines = textOf(result)[0]!.split('\n')
    expect(lines[0]).toContain('done AppView act page="reading"')
    expect(lines[1]).toBe('while the steps ran: Error: save blew up')
  })

  it('3. refuses when a step targets built-in or restyled UI', async () => {
    const { said, kept } = await call(
      { page: 'reading', steps: [{ do: 'click', part: 'shell.sidebar.new' }] },
      { kind: 'cannot', reason: 'unsupported', tryout: 'not-yours' },
      'act',
    )
    expect(kept).toEqual([])
    expect(said).toBe(
      'AppView act did not run: a step lands on a part that no plugin of this tenant draws, so no step ran. Sending it again will not help. Instead: act on parts of your plugin; the others can only be looked at.',
    )
  })

  it('a step on a control that no page answers for lists the parts that hold such pages', async () => {
    const { said } = await call(
      {
        page: 'conversation',
        steps: [{ do: 'type', part: 'session.turn', control: '月份', text: '24' }],
      },
      { kind: 'cannot', reason: 'unsupported', tryout: 'not-drawn', parts: ['session.message'] },
      'act',
    )
    expect(said).toContain(
      'steps: no page drawn inside the part answers for controls now; parts that hold such a page are session.message; you gave ',
    )
  })

  it('4. refuses and lists the drawn parts when the named part is absent', async () => {
    const { said, kept } = await call(
      { page: 'reading', steps: [{ do: 'click', part: 'reading.missing' }] },
      {
        kind: 'cannot',
        reason: 'unsupported',
        tryout: 'not-drawn',
        parts: ['reading.page', 'reading.input'],
      },
      'act',
    )
    expect(kept).toEqual([])
    expect(said).toBe(
      'AppView act did not run: one thing to correct. steps: a part they name is not drawn on this page now; drawn are reading.page, reading.input; you gave [{"do":"click","part":"reading.missing"}].',
    )
  })

  it('names every page there is when no page has the id asked for', async () => {
    const { said, kept } = await call(
      { page: 'session' },
      {
        kind: 'cannot',
        reason: 'no-page',
        pages: [
          { id: 'conversation', title: '对话' },
          { id: 'notes', title: '记事' },
        ],
      },
      'look',
    )
    expect(kept).toEqual([])
    expect(said).toBe(
      'AppView look did not run: one thing to correct. page: no page has this id; the pages now are conversation (对话), notes (记事); you gave "session".',
    )
  })

  it('5. answers client-absent when no client of this tenant is connected, and warns not to repeat blindly on unknown', async () => {
    const absent = await call({ page: 'reading', steps }, { kind: 'client-absent' }, 'act')
    expect(absent.kept).toEqual([])
    expect(absent.said).toBe(
      'AppView act did not run: no desktop app of this tenant is open. First ask the person to open it. Then send the same call again.',
    )

    const expired = await call(
      { page: 'reading', steps },
      { kind: 'unavailable', why: 'expired' },
      'act',
    )
    expect(expired.said).toBe(
      'AppView act: whether the steps ran is not known. Look with AppView look before you send it again.',
    )

    const unsent = await call(
      { page: 'reading', steps },
      { kind: 'unavailable', why: 'too-many' },
      'act',
    )
    expect(unsent.said).toContain('Nothing was done; send the same call again in a minute.')

    const lookExpired = await call(
      { page: 'reading' },
      { kind: 'unavailable', why: 'expired' },
      'look',
    )
    expect(lookExpired.said).toContain('the app did not answer in time')

    const emptyDrawn = await call(
      { page: 'reading', steps: [{ do: 'click', part: 'reading.missing' }] },
      { kind: 'cannot', reason: 'unsupported', tryout: 'not-drawn', parts: [] },
      'act',
    )
    expect(emptyDrawn.said).toContain('nothing is drawn')

    const noPartsField = await call(
      { page: 'reading', steps: [{ do: 'click', part: 'reading.missing' }] },
      { kind: 'cannot', reason: 'unsupported', tryout: 'not-drawn' },
      'act',
    )
    expect(noPartsField.said).toContain('nothing is drawn')

    const { definition } = tool()
    expect(
      definition.kind === 'commands' && definition.commands.find(c => c.name === 'act')?.readOnly,
    ).toBe(false)
  })

  it('rejects an empty or over-20 step list before sending anything', async () => {
    expect(
      await call({ page: 'reading', steps: [] }, { kind: 'client-absent' }, 'act'),
    ).toHaveProperty('failure')
    const twentyOne = Array.from({ length: 21 }, () => ({ do: 'click', part: 'a.b' }))
    expect(
      await call({ page: 'reading', steps: twentyOne }, { kind: 'client-absent' }, 'act'),
    ).toHaveProperty('failure')

    const badWait = await call(
      { page: 'reading', wait: 2, steps: [{ do: 'click', part: 'a.b' }] },
      { kind: 'client-absent' },
      'act',
    )
    expect(badWait.said).toBe(
      'AppView act did not run: one thing to correct. wait_for: it is missing; wait_text and wait need it.',
    )

    const cancelled = await call(
      { page: 'reading', steps: [{ do: 'click', part: 'a.b' }] },
      { kind: 'cancelled' },
      'act',
    )
    expect(cancelled.said).toBe('AppView act was stopped before it had an answer.')

    expect('failure' in createAppViewAuthor(json({}))).toBe(true)
  })
})
