// A frame of another origin is closed to the script of the page around it; the script beside that frame reads it.
// Each such script tells the pages around it which document it is, so that they know which of their frames shows it.
const LINK = 'omne-link'
const SHOWN_PX = 24
const FRAME_DEPTH = 3

const names = new Map<MessageEventSource, string>()

addEventListener(
  'message',
  event => {
    const said = (event.data as Record<string, unknown> | null)?.[LINK]
    if (typeof said !== 'string' || event.source === null) return
    event.stopImmediatePropagation()
    names.set(event.source, said)
  },
  true,
)

export function introduce(name: string): void {
  if (window === top || frameElement !== null) return
  for (let around: Window = parent; ; around = around.parent) {
    around.postMessage({ [LINK]: name }, '*')
    if (around === around.parent) return
  }
}

export function frameOf(element: Element): string | undefined {
  if (element.localName !== 'iframe') return undefined
  const { contentWindow, contentDocument } = element as HTMLIFrameElement
  if (contentWindow === null || contentDocument !== null) return undefined
  const { width, height } = element.getBoundingClientRect()
  return width >= SHOWN_PX && height >= SHOWN_PX && element.checkVisibility()
    ? names.get(contentWindow)
    : undefined
}

function framesIn(root: Document | ShadowRoot): HTMLIFrameElement[] {
  const found = [...root.querySelectorAll('iframe')]
  for (const element of root.querySelectorAll('*'))
    if (element.shadowRoot !== null) found.push(...framesIn(element.shadowRoot))
  return found
}

/** This document and the ones of its frames it can read itself. */
export function documents(): Document[] {
  const found: Document[] = []
  const walk = (page: Document, depth: number) => {
    found.push(page)
    if (depth >= FRAME_DEPTH) return
    for (const frame of framesIn(page)) {
      const inside = frame.contentDocument
      if (inside !== null) walk(inside, depth + 1)
    }
  }
  walk(document, 0)
  return found.filter(page => (page.body as HTMLElement | null) !== null)
}

export const closedFrames = (): readonly (readonly [string, HTMLIFrameElement])[] =>
  documents()
    .flatMap(framesIn)
    .flatMap(element => {
      const name = frameOf(element)
      return name === undefined ? [] : [[name, element] as const]
    })
