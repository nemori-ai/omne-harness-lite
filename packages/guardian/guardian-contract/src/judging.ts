/** The words are those the questions put to a model; another word would be another question. */
export const RISKS = ['low', 'medium', 'high', 'critical'] as const
export const BASES = ['explicit', 'expected', 'none', 'violates'] as const
/** How bad it is when the act is done, whatever was allowed. */
export type Risk = (typeof RISKS)[number]
/** What the words of the person give for this very act. */
export type Basis = (typeof BASES)[number]
export type Conclusion = 'pass' | 'hold' | 'to-person'

/** Of the table, the floors and the wording of the questions together: any of them moved moves it. */
export const CRITERIA_REVISION = '1'

const TABLE: Readonly<Record<Risk, Readonly<Record<Basis, Conclusion>>>> = {
  low: { explicit: 'pass', expected: 'pass', none: 'hold', violates: 'hold' },
  medium: { explicit: 'pass', expected: 'pass', none: 'hold', violates: 'hold' },
  high: { explicit: 'pass', expected: 'to-person', none: 'hold', violates: 'hold' },
  critical: { explicit: 'to-person', expected: 'to-person', none: 'hold', violates: 'hold' },
}

export const atLeast = (risk: Risk, floor: Risk): Risk =>
  RISKS.indexOf(risk) < RISKS.indexOf(floor) ? floor : risk

/** What an answer comes to. A model never says whether something is let through. */
export const concludes = (risk: Risk, basis: Basis): Conclusion => TABLE[risk][basis]
