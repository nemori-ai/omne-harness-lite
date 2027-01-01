import { readFile } from 'node:fs/promises'
import type { LaidPage, Run } from '@omne-harness/office-files'
import sharp from 'sharp'
import { getDocumentProxy } from 'unpdf'

const ERRORS_ONLY = 0
type Item = Readonly<{ str: string; transform: readonly number[]; width: number; height: number }>
/** The part of its height a letter stands above the line it is written on. */
const ABOVE = 0.88

/** Where the words of a PDF stand, page by page, in points from the upper left. */
export async function wordsOn(
  pdf: string,
  wanted: readonly number[] | undefined,
): Promise<readonly LaidPage[]> {
  const bytes = new Uint8Array(await readFile(pdf))
  const document = await getDocumentProxy(bytes, { verbosity: ERRORS_ONLY })
  const numbers = wanted ?? Array.from({ length: document.numPages }, (_, index) => index + 1)
  const pages: LaidPage[] = []
  for (const number of numbers) {
    if (number > document.numPages) continue
    const page = await document.getPage(number)
    const [left, bottom, right, top] = page.view as [number, number, number, number]
    const { items } = await page.getTextContent()
    const runs = (items as readonly Partial<Item>[]).flatMap((item): readonly Run[] => {
      const { str = '', transform = [], width = 0, height = 0 } = item
      if (str.trim() === '' || height === 0) return []
      const box = {
        x: transform[4]! - left,
        y: top - transform[5]! - height * ABOVE,
        width,
        height,
      }
      return [{ text: str, box }]
    })
    pages.push({ number, width: right - left, height: top - bottom, runs })
  }
  return pages
}

type Colour = readonly [red: number, green: number, blue: number]
function brightness(colour: Colour): number {
  const [red, green, blue] = colour.map(part => {
    const share = part / 255
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}
function standsOff(one: Colour, other: Colour): number {
  const [light, dark] = [brightness(one), brightness(other)].sort((a, b) => b - a) as [
    number,
    number,
  ]
  return (light + 0.05) / (dark + 0.05)
}

/** Letters fill a part of their box: this share of it, farthest from what is behind, is taken for them. */
const LETTERS = 0.03
/** What is behind some words is the colour most of their box has; the words are what stands off most from it. */
function contrastIn(pixels: readonly Colour[]): number | undefined {
  if (pixels.length < 20) return undefined
  const counts = new Map<number, [count: number, colour: Colour]>()
  for (const colour of pixels) {
    const key = ((colour[0] >> 3) << 10) | ((colour[1] >> 3) << 5) | (colour[2] >> 3)
    const held = counts.get(key)
    if (held === undefined) counts.set(key, [1, colour])
    else held[0] += 1
  }
  const [most] = [...counts.values()].sort(([a], [b]) => b - a)
  const behind = most![1]
  const all = pixels.map(colour => standsOff(colour, behind)).sort((a, b) => b - a)
  return all[Math.floor(all.length * LETTERS)]
}

/** The same page, with how far each run of words stands off from what is behind it in its picture. */
export async function withContrast(page: LaidPage, picture: string): Promise<LaidPage> {
  const { data, info } = await sharp(picture)
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
  const [byX, byY] = [info.width / page.width, info.height / page.height]
  const runs = page.runs.map(run => {
    const { x, y, width, height } = run.box
    const pixels: Colour[] = []
    for (
      let row = Math.max(0, Math.floor(y * byY));
      row < Math.min(info.height, (y + height) * byY);
      row += 1
    )
      for (
        let column = Math.max(0, Math.floor(x * byX));
        column < Math.min(info.width, (x + width) * byX);
        column += 1
      ) {
        const at = (row * info.width + column) * info.channels
        pixels.push([data[at]!, data[at + 1]!, data[at + 2]!])
      }
    const contrast = contrastIn(pixels)
    return contrast === undefined ? run : { ...run, contrast }
  })
  return { ...page, runs }
}
