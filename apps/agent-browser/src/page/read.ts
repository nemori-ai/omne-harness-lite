import { closedFrames, documents } from './frames.ts'
import { elementOf } from './nodes.ts'

const NOTHING_SAID = /^(?:logo|icon|avatar|image|photo|banner|decorative)$/iu
const ALT_CHARS = 160
const MAX_ALTS = 24

function pictures(within: ParentNode, beside: string): string[] {
  const said: string[] = []
  for (const image of within.querySelectorAll<HTMLImageElement>('img[alt]')) {
    const alt = image.alt.trim()
    if (said.length >= MAX_ALTS) break
    if (alt === '' || alt.length > ALT_CHARS || NOTHING_SAID.test(alt) || beside.includes(alt))
      continue
    const { width, height } = image.getBoundingClientRect()
    if (width > 0 && height > 0) said.push(`[img: ${alt}]`)
  }
  return said
}

const withPictures = (element: HTMLElement): string => {
  const shown = element.innerText ?? element.textContent ?? ''
  return [shown, ...pictures(element, shown)].join('\n').trim()
}

export function text(node: number | null): string {
  if (node === null)
    return documents()
      .map(page => withPictures(page.body))
      .filter(each => each !== '')
      .join('\n\n')
  const element = elementOf(node)
  return element === undefined ? '' : withPictures(element)
}

export const says = (wanted: string): boolean =>
  documents().some(page => page.body.innerText.includes(wanted))

export const frames = (): readonly string[] => closedFrames().map(([name]) => name)

export function canvasShare(): number {
  const view = innerWidth * innerHeight
  if (view === 0) return 0
  let covered = 0
  for (const canvas of document.querySelectorAll('canvas')) {
    const at = canvas.getBoundingClientRect()
    const wide = Math.max(0, Math.min(at.right, innerWidth) - Math.max(at.left, 0))
    const high = Math.max(0, Math.min(at.bottom, innerHeight) - Math.max(at.top, 0))
    covered += wide * high
  }
  return Math.min(1, covered / view)
}

const CHALLENGES = {
  turnstile:
    '.cf-turnstile,[name="cf-turnstile-response"],script[src*="challenges.cloudflare.com"]',
  recaptcha: '.g-recaptcha,[name="g-recaptcha-response"]',
  hcaptcha: '.h-captcha,[name="h-captcha-response"]',
} as const

export function challenge(): keyof typeof CHALLENGES | null {
  for (const [vendor, mark] of Object.entries(CHALLENGES))
    if (document.querySelector(mark) !== null) return vendor as keyof typeof CHALLENGES
  return null
}

export function viewport() {
  const page = document.documentElement
  const body = document.body as HTMLElement | null
  return {
    y: Math.round(scrollY),
    width: page.clientWidth,
    height: innerHeight,
    clientHeight: page.clientHeight,
    totalHeight: Math.round(Math.max(page.scrollHeight, body?.scrollHeight ?? 0)),
  }
}
