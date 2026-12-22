import { lazy, Suspense, useState } from 'react'
import type { ShellLoginState } from '@omne-harness/shell-contract'

/** Its own chunk, asked for only at the gate: who is signed in already never downloads it. Without it the gate works. */
const GateStage = lazy(() =>
  import('./gate-stage.tsx').catch(() => ({ default: () => <div className="shell-stage" /> })),
)

const PHASES = { 'signed-out': 'open', 'signing-in': 'waiting', 'signed-in': 'leaving' } as const

export const atGate = (login: ShellLoginState): boolean =>
  login === 'signed-out' || login === 'signing-in'

/** The stage while the gate is there, and for the moment after a login in which its beans go home. */
export function GateScene({ login }: { readonly login: ShellLoginState }): React.ReactNode {
  const [staged, setStaged] = useState(atGate(login))
  if (atGate(login) && !staged) setStaged(true)
  if (login === 'signing-out' && staged) setStaged(false)
  if (!staged || login === 'signing-out') return null
  return (
    <Suspense fallback={null}>
      <GateStage phase={PHASES[login]} gone={() => setStaged(false)} />
    </Suspense>
  )
}
