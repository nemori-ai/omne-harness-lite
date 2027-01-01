import type { OfficePackage } from './package.ts'
import { readPowerPoint, slidePaths } from './powerpoint.ts'
import { below, branches, child, treeOf, wordsIn, type Branch } from './tree.ts'
import { attributeOf } from './xml.ts'

/** In points, from the upper left corner of the page. */
export type Box = Readonly<{ x: number; y: number; width: number; height: number }>
export type Frame = Readonly<{
  at: string
  box: Box
  words: string
  /** It hides what stands below it: a picture, or a shape that is filled. */
  isPicture: boolean
  /** Turned, written from top to bottom, or one that grows with its words: they are not measured against it. */
  isLoose: boolean
}>
export type SlideFrames = Readonly<{ at: string; isHidden: boolean; frames: readonly Frame[] }>

const NOTHING = '<none/>'
const PER_POINT = 12_700
type Way = Readonly<{ x: number; y: number; byX: number; byY: number }>
const STRAIGHT: Way = { x: 0, y: 0, byX: 1, byY: 1 }

const numberOf = (of: Branch | undefined, name: string) =>
  of === undefined ? 0 : Number(attributeOf(of, name) ?? 0)
const xfrmOf = (shape: Branch): Branch | undefined =>
  child(shape, 'xfrm') ??
  ['spPr', 'grpSpPr']
    .map(name => child(shape, name))
    .flatMap(of => (of ? [child(of, 'xfrm')] : []))[0]

function boxOf(xfrm: Branch, way: Way): Box | undefined {
  const [off, ext] = [child(xfrm, 'off'), child(xfrm, 'ext')]
  if (off === undefined || ext === undefined) return undefined
  return {
    x: (way.x + numberOf(off, 'x') * way.byX) / PER_POINT,
    y: (way.y + numberOf(off, 'y') * way.byY) / PER_POINT,
    width: (numberOf(ext, 'cx') * way.byX) / PER_POINT,
    height: (numberOf(ext, 'cy') * way.byY) / PER_POINT,
  }
}

/** How what stands in a group is placed on the page. */
function wayInto(group: Branch, way: Way): Way {
  const xfrm = xfrmOf(group)
  const [off, ext, from, size] = ['off', 'ext', 'chOff', 'chExt'].map(name =>
    xfrm === undefined ? undefined : child(xfrm, name),
  )
  if (from === undefined || size === undefined) return way
  const byX = numberOf(size, 'cx') === 0 ? 1 : numberOf(ext, 'cx') / numberOf(size, 'cx')
  const byY = numberOf(size, 'cy') === 0 ? 1 : numberOf(ext, 'cy') / numberOf(size, 'cy')
  return {
    x: way.x + (numberOf(off, 'x') - numberOf(from, 'x') * byX) * way.byX,
    y: way.y + (numberOf(off, 'y') - numberOf(from, 'y') * byY) * way.byY,
    byX: way.byX * byX,
    byY: way.byY * byY,
  }
}

const placeholderOf = (shape: Branch): Branch | undefined =>
  [...below(shape, ({ name }) => name === 'txBody')].find(({ name }) => name === 'ph')
const SAME_KIND: Readonly<Record<string, string>> = {
  ctrTitle: 'title',
  subTitle: 'body',
  obj: 'body',
}
const kindOf = (ph: Branch) => {
  const type = attributeOf(ph, 'type') ?? 'body'
  return SAME_KIND[type] ?? type
}

/** Where a placeholder stands that says nothing of it itself: as in the layout, or else as in the master. */
function inherited(pack: OfficePackage, path: string): (shape: Branch) => Branch | undefined {
  const targetOf = (from: string, type: string) =>
    pack.relationsOf(from).find(each => each.type === type && !each.isOutside)?.target
  const layout = targetOf(path, 'slideLayout')
  const master = layout === undefined ? undefined : targetOf(layout, 'slideMaster')
  const shapes = [layout, master].map(part =>
    part === undefined
      ? []
      : [...below(treeOf(pack.text(part) ?? NOTHING))].filter(({ name }) => name === 'sp'),
  )
  return shape => {
    const own = placeholderOf(shape)
    if (own === undefined) return undefined
    const index = attributeOf(own, 'idx')
    for (const all of shapes) {
      const known = all.flatMap(each => {
        const ph = placeholderOf(each)
        return ph === undefined ? [] : [[each, ph] as const]
      })
      const same =
        known.find(([, ph]) => index !== undefined && attributeOf(ph, 'idx') === index) ??
        known.find(([, ph]) => kindOf(ph) === kindOf(own))
      const xfrm = same && xfrmOf(same[0])
      if (xfrm !== undefined) return xfrm
    }
    return undefined
  }
}

const isFilled = (shape: Branch) =>
  branches(child(shape, 'spPr') ?? shape).some(({ name }) =>
    /^(?:solid|grad|blip|patt)Fill$/u.test(name),
  )

/** Where each thing on each slide stands, the lowest first. */
export function slideFrames(pack: OfficePackage): readonly SlideFrames[] {
  const places = new Map<string, string>()
  readPowerPoint(pack, Infinity, (path, at, _pieces, start) => {
    const key = `${path}\n${String(start)}`
    if (!places.has(key)) places.set(key, at)
  })
  return slidePaths(pack).map((path, index) => {
    const at = `第 ${String(index + 1)} 张`
    const [root] = branches(treeOf(pack.text(path) ?? NOTHING))
    const placed = inherited(pack, path)
    const frames: Frame[] = []
    const walk = (of: Branch, way: Way): void => {
      for (const each of branches(of)) {
        if (each.name === 'grpSp') walk(each, wayInto(each, way))
        else if (['sp', 'pic', 'graphicFrame'].includes(each.name)) {
          const xfrm = xfrmOf(each) ?? placed(each)
          const box = xfrm === undefined ? undefined : boxOf(xfrm, way)
          const body = child(each, 'txBody')
          const properties = body === undefined ? undefined : child(body, 'bodyPr')
          const turned = properties === undefined ? undefined : attributeOf(properties, 'vert')
          if (box !== undefined)
            frames.push({
              at: places.get(`${path}\n${String(each.start)}`) ?? at,
              box,
              words: each.name === 'sp' && body !== undefined ? wordsIn(body) : '',
              isPicture: each.name === 'pic' || (each.name === 'sp' && isFilled(each)),
              isLoose:
                numberOf(xfrm, 'rot') !== 0 ||
                (turned !== undefined && turned !== 'horz') ||
                (properties !== undefined && child(properties, 'spAutoFit') !== undefined),
            })
        } else if (['cSld', 'spTree'].includes(each.name)) walk(each, way)
      }
    }
    if (root !== undefined) walk(root, STRAIGHT)
    const isHidden = ['0', 'false'].includes((root && attributeOf(root, 'show')) ?? '')
    return { at, isHidden, frames }
  })
}
