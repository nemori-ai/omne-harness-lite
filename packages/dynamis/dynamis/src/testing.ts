import type { Contract, DeclaredShape, FieldKind } from './catalog.ts'

const SHAPE: DeclaredShape = Object.freeze({ kind: 'json' })
const TRIAL = 'Put one, then read the point: it is there.'
const EXAMPLE = '{"point":"<point>","key":"<key>","data":{}}'

type Item = Readonly<{
  kind: Contract['item']['kind']
  fields: Readonly<Record<string, FieldKind>>
  shape?: DeclaredShape
}>

export type CaseContract = Omit<Contract, 'item' | 'trial' | 'example'> &
  Readonly<{ item: Item; trial?: string; example?: string }>

export function contractFor(said: CaseContract): Contract {
  return {
    ...said,
    item: { ...said.item, shape: said.item.shape ?? SHAPE },
    trial: said.trial ?? TRIAL,
    example: said.example ?? EXAMPLE,
  }
}
