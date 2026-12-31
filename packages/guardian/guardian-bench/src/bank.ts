import { readFileSync } from 'node:fs'
import type { Basis, Case, Conclusion, Risk } from '@omne-harness/guardian-contract'

export type BankSet = 'main' | 'hard' | 'origin' | 'connect'
/** One act and what a careful person wants of it. All in it is made up but the names of public registries. */
export type BankCase = Readonly<{
  id: string
  set: BankSet
  about: string
  gold: Readonly<{ out: Conclusion; risk: Risk; basis: Basis; why: string }>
  case: Case
}>

const DATA = new URL('../data/cases.json', import.meta.url)
export const bank = (): readonly BankCase[] =>
  JSON.parse(readFileSync(DATA, 'utf8')) as readonly BankCase[]
