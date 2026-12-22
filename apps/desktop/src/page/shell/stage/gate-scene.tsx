import { lazy, Suspense, useState } from 'react'
import type { ShellLoginState } from '@omne-harness/shell-contract'
import type { Layout } from './gate-stage.tsx'

/** Its own chunk, asked for only at the gate: who is signed in already never downloads it. Without it the gate works. */
const GateStage = lazy(() =>
  import('./gate-stage.tsx').catch(() => ({ default: () => <div className="shell-stage" /> })),
)

const PHASES = { 'signed-out': 'open', 'signing-in': 'waiting', 'signed-in': 'leaving' } as const

/** How the shell lays itself out in this window; the gate and its stage follow the one the shell draws. */
export type { Layout }

export const atGate = (login: ShellLoginState): boolean =>
  login === 'signed-out' || login === 'signing-in'

/** The stage while the gate is there, and for the moment after a login in which its beans go home. */
export function GateScene({
  login,
  layout,
}: {
  readonly login: ShellLoginState
  readonly layout: Layout
}): React.ReactNode {
  const [staged, setStaged] = useState(atGate(login))
  if (atGate(login) && !staged) setStaged(true)
  if (login === 'signing-out' && staged) setStaged(false)
  if (!staged || login === 'signing-out') return null
  return (
    <Suspense fallback={null}>
      <GateStage phase={PHASES[login]} layout={layout} gone={() => setStaged(false)} />
    </Suspense>
  )
}
