import { AS_TEXT, sameView, type ViewName } from '@omne-harness/file-view-contract'
import type { WayToDraw } from './view-offer.ts'

/** What two versions are shown in. `text`: as one text with what was put in and taken out. */
export type CompareWay =
  | Readonly<{ kind: 'text' }>
  | Readonly<{ kind: 'one'; view: WayToDraw }>
  | Readonly<{ kind: 'apart'; view: WayToDraw }>
  | Readonly<{ kind: 'none' }>

const isText = (view: ViewName): boolean => sameView(view, AS_TEXT)

/** What a person picked for comparing holds; else what tells the change by itself, else each version drawn apart. */
export function compareWay(
  ways: readonly WayToDraw[],
  given: Readonly<{ picked: ViewName | null; areTexts: boolean }>,
): CompareWay {
  const { picked, areTexts } = given
  const drawn = ways.filter(way => !isText(way))
  const as = (view: WayToDraw): CompareWay => ({
    kind: view.item.compares === true ? 'one' : 'apart',
    view,
  })
  if (picked !== null) {
    const found = drawn.find(way => sameView(way, picked))
    if (found !== undefined) return as(found)
    if (areTexts && isText(picked)) return { kind: 'text' }
  }
  const byItself = drawn.find(({ item }) => item.compares === true)
  if (byItself !== undefined) return as(byItself)
  if (areTexts) return { kind: 'text' }
  const [first] = drawn
  return first === undefined ? { kind: 'none' } : as(drawn.find(({ spare }) => !spare) ?? first)
}
