import { backgroundVerdict } from '../src/background-verdict.ts'

type Relation = 'foreground' | 'background'

let relation: Relation = 'foreground'
let settled = false
let asking = false

export const positionAsks = () => {
  if (settled || relation !== 'foreground') return
  asking = true
}

export const positionAnswered = () => {
  asking = false
}

export const moveToBackground = () => {
  const facts = {
    settled,
    relation,
    allowed: true,
    wait: 'none',
    suspended: false,
    keepsWait: false,
    askingBelow: asking,
  } as const
  if (backgroundVerdict(facts) === 'movable') relation = 'background'
}

export const settle = () => {
  settled = true
  asking = false
}

export const invNoBackgroundWhileAsking = () => !(relation === 'background' && asking)
