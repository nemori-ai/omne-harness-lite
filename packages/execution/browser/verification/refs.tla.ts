import { refNameOf, refOf, tabIdOf, tabNameOf } from '../src/refs.ts'

let bad = false
let steps = 0

const validIncarnation = (inc: string): boolean => /^[0-9a-z]{1,16}$/u.test(inc)

export const doTab = (inc: string, generation: number, serial: number) => {
  if (steps >= 4) return
  steps += 1
  if (generation < 0 || serial < 0 || !validIncarnation(inc)) return
  const id = tabIdOf(inc, generation, serial)
  const name = tabNameOf(id)
  if (
    name === undefined ||
    name.incarnation !== inc ||
    name.generation !== generation ||
    name.serial !== serial
  )
    bad = true
}

export const doRef = (document: number, node: number) => {
  if (steps >= 4) return
  steps += 1
  if (document < 0 || node < 0) return
  const tab = tabIdOf('abc', 1, 1)
  const ref = refOf(tab, document, node)
  const name = refNameOf(ref)
  if (name === undefined || name.tab !== tab || name.document !== document || name.node !== node)
    bad = true
}

export const doMalformed = (text: string) => {
  if (steps >= 4) return
  steps += 1
  if (text === '') return
  const tab = tabNameOf(text)
  if (tab !== undefined && (tab.incarnation === '' || tab.generation < 0 || tab.serial < 0))
    bad = true
  const ref = refNameOf(text)
  if (ref !== undefined && tabNameOf(ref.tab) === undefined) bad = true
}

export const invNamesRoundTripAndRejectMalformed = () => !bad
