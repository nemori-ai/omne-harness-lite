import type { Finding } from './check.ts'
import { slideFrames, type Box, type Frame } from './frames.ts'
import { BadPart, openPackage } from './package.ts'
import { BadXml } from './xml.ts'
import type { PackageLimits, Unreadable } from './zip.ts'

/** A run of words as it stands on a page once it is laid out. */
export type Run = Readonly<{
  text: string
  box: Box
  /** How its colour stands off from what is behind it, 1 to 21; nothing where that was not looked at. */
  contrast?: number
}>
/** `number` counts the pages from 1 as they are laid out: a slide that is hidden is none. */
export type LaidPage = Readonly<{
  number: number
  width: number
  height: number
  runs: readonly Run[]
}>
export type LayoutFaults = Readonly<{
  found: readonly Finding[]
  /** Boxes whose words were not found again on the page: nothing is said of them. */
  unmeasured: readonly string[]
}>

const flat = (text: string) => text.normalize('NFKC').replace(/\s+/gu, '')
const rounded = (value: number) => String(Math.round(value))
/** Points a line may reach over before anybody sees it, and the part of its height. */
const slack = ({ height }: Box) => Math.max(3, height * 0.25)

/** The runs of each box: a page is written box by box, the lowest first, and each says its own words in order. */
function runsOf(frames: readonly Frame[], runs: readonly Run[]) {
  const own = new Map<Frame, Run[]>()
  const left = new Set(runs)
  for (const frame of frames) {
    let rest = flat(frame.words)
    const taken: Run[] = []
    for (const run of left) {
      const said = flat(run.text)
      if (said === '' || !rest.startsWith(said)) continue
      taken.push(run)
      rest = rest.slice(said.length)
      if (rest === '') break
    }
    if (rest !== '' || taken.length === 0) continue
    for (const run of taken) left.delete(run)
    own.set(frame, taken)
  }
  return own
}

/** Runs beside each other, as the lines they make. */
function linesOf(runs: readonly Run[]): readonly Run[] {
  const lines: Run[] = []
  for (const run of runs) {
    const last = lines.at(-1)
    const isBeside =
      last !== undefined &&
      Math.abs(last.box.y + last.box.height - run.box.y - run.box.height) < run.box.height * 0.3 &&
      run.box.x >= last.box.x + last.box.width - 2 &&
      run.box.x - last.box.x - last.box.width < run.box.height * 1.5
    if (!isBeside) lines.push(run)
    else {
      const y = Math.min(last.box.y, run.box.y)
      const bottom = Math.max(last.box.y + last.box.height, run.box.y + run.box.height)
      const width = run.box.x + run.box.width - last.box.x
      const box = { x: last.box.x, y, width, height: bottom - y }
      lines[lines.length - 1] = { text: last.text + run.text, box }
    }
  }
  return lines
}

const UNIT =
  /^(?:%|‰|°|[万亿千百]|[美欧日]?元|块|个|人|件|次|天|日|月|年|小时|分钟|秒|页|套|台|吨|家|份|米|公里|倍|[kKmMgG]?[gBm]\b)/u
/** A number in two, or a number without what it counts, at the end of a line. */
function parted(lines: readonly Run[], at: string, isRunning = false): readonly Finding[] {
  return lines.slice(1).flatMap((line, index) => {
    const before = lines[index]!
    const [end, start] = [before.text.trimEnd(), line.text.trimStart()]
    const isBelow = line.box.y > before.box.y + before.box.height * 0.5
    const isNumber = /\d$/u.test(end) && /^[\d.,]*\d/u.test(start) && !/\d{4,}$/u.test(end)
    if (!isBelow || !/\d$/u.test(end) || (!isNumber && (isRunning || !UNIT.test(start)))) return []
    const said = `${/\S{0,8}$/u.exec(end)![0]} / ${/^\S{0,6}/u.exec(start)![0]}`
    return [{ at, says: `${JSON.stringify(said)}: a number is parted at the end of a line` }]
  })
}

const LARGE = 18
/** What the guidelines for the web ask of words that are large, 3, and of others, 4.5, less what a picture of thin letters loses. */
const ENOUGH = { large: 2.7, other: 4 }
function pale(runs: readonly Run[], at: string): readonly Finding[] {
  const weak = runs.filter(({ contrast, box, text }) => {
    if (contrast === undefined || !/[\p{L}\p{N}]/u.test(text)) return false
    return contrast < (box.height >= LARGE ? ENOUGH.large : ENOUGH.other)
  })
  const [worst] = [...weak].sort((a, b) => a.contrast! - b.contrast!)
  if (worst === undefined) return []
  const others = weak.length - 1
  return [
    {
      at,
      says: `${JSON.stringify(worst.text.trim().slice(0, 20))} hardly stands off from what is behind it (${worst.contrast!.toFixed(1)} to 1)${others === 0 ? '' : `, and ${String(others)} more`}`,
    },
  ]
}

function beyond(line: Run, { x, y, width, height }: Box): readonly string[] {
  const { box } = line
  const most = slack(box)
  return [
    [x - box.x, 'left'],
    [y - box.y, 'top'],
    [box.x + box.width - x - width, 'right'],
    [box.y + box.height - y - height, 'bottom'],
  ].flatMap(([over, side]) =>
    Number(over) > most ? [`${rounded(Number(over))} pt at the ${String(side)}`] : [],
  )
}

/** The part of the smaller that both cover. */
function shared(one: Box, other: Box): number {
  const across = Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x)
  const down = Math.min(one.y + one.height, other.y + other.height) - Math.max(one.y, other.y)
  const least = Math.min(one.width * one.height, other.width * other.height)
  return across <= 0 || down <= 0 || least === 0 ? 0 : (across * down) / least
}
const TOUCHING = 0.2

function slideFaults(frames: readonly Frame[], page: LaidPage, at: string): LayoutFaults {
  const own = runsOf(frames, page.runs)
  const found: Finding[] = []
  const whole: Box = { x: 0, y: 0, width: page.width, height: page.height }
  const lines = new Map([...own].map(([frame, runs]) => [frame, linesOf(runs)]))
  for (const [frame, said] of lines) {
    const off = said.flatMap(line => beyond(line, whole))
    const out = frame.isLoose ? [] : said.flatMap(line => beyond(line, frame.box))
    if (off.length > 0) found.push({ at: frame.at, says: `its words leave the page: ${off[0]!}` })
    else if (out.length > 0)
      found.push({ at: frame.at, says: `its words leave it: ${out.at(-1)!}` })
    found.push(...parted(said, frame.at), ...pale(own.get(frame)!, frame.at))
  }
  const all = [...lines]
  all.forEach(([frame, said], index) => {
    for (const [other, its] of all.slice(index + 1))
      if (said.some(one => its.some(two => shared(one.box, two.box) > TOUCHING)))
        found.push({ at: frame.at, says: `its words and those of ${other.at} stand on each other` })
    const above = frames.slice(frames.indexOf(frame) + 1)
    const cover = above.find(
      ({ isPicture, box, at: its }) =>
        isPicture && its !== frame.at && said.some(line => shared(line.box, box) > TOUCHING),
    )
    if (cover !== undefined)
      found.push({ at: frame.at, says: `its words are covered by ${cover.at}` })
  })
  const unmeasured = frames.filter(frame => flat(frame.words) !== '' && !own.has(frame))
  return { found, unmeasured: unmeasured.map(frame => (frame.at === at ? at : frame.at)) }
}

const pageFaults = (page: LaidPage, at: string): readonly Finding[] => {
  const lines = linesOf(page.runs)
  const whole: Box = { x: 0, y: 0, width: page.width, height: page.height }
  const off = lines.flatMap(line => beyond(line, whole))
  return [
    ...(off.length > 0 ? [{ at, says: `words leave the page: ${off[0]!}` }] : []),
    ...parted(lines, at, true),
    ...pale(page.runs, at),
  ]
}

/** Numbers that do not fit their column are shown as signs: the words beside them say where. */
const unfit = (page: LaidPage): readonly Finding[] =>
  page.runs
    .filter(({ text }) => /^#{2,}$/u.test(text.trim()))
    .map(({ box }) => {
      const row = page.runs.filter(
        run => Math.abs(run.box.y - box.y) < box.height / 2 && !/^#+$/u.test(run.text.trim()),
      )
      const beside =
        row.length === 0 ? '' : ` beside ${JSON.stringify(row[0]!.text.trim().slice(0, 20))}`
      return { at: '', says: `a number${beside} does not fit its column and is shown as ###` }
    })

/** What is wrong with how a file looks, as far as it can be measured. */
export function layoutFaults(
  bytes: Uint8Array,
  pages: readonly LaidPage[],
  limits: PackageLimits,
): LayoutFaults | Unreadable {
  try {
    const pack = openPackage(bytes, limits)
    if (typeof pack === 'string') return pack
    if (pack.kind === 'excel') return { found: pages.flatMap(unfit), unmeasured: [] }
    if (pack.kind === 'word')
      return {
        found: pages.flatMap(page => pageFaults(page, `第 ${String(page.number)} 页`)),
        unmeasured: [],
      }
    const shown = slideFrames(pack).filter(({ isHidden }) => !isHidden)
    const all = pages.flatMap(page => {
      const slide = shown[page.number - 1]
      return slide === undefined ? [] : [slideFaults(slide.frames, page, slide.at)]
    })
    return {
      found: all.flatMap(({ found }) => found),
      unmeasured: all.flatMap(({ unmeasured }) => unmeasured),
    }
  } catch (error) {
    if (error instanceof BadXml || error instanceof BadPart) return 'damaged'
    throw error
  }
}
