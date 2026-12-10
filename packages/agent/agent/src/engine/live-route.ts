import type { Access, LoopNamedCall, LoopNamedCalls } from '@omne-harness/agent-contract'

const conversing = (named: LoopNamedCall): boolean => named.fields['conversation'] === true

/** Which live model a live call is sent to, when the port names it: a call that names no model, or opens on the conversation. */
export function askLiveRoute<P>(
  live: LoopNamedCalls<P>['live'],
  access: Access<P>,
  named: LoopNamedCall,
): ReturnType<LoopNamedCalls<P>['live']> | null {
  if (named.command !== 'live') return null
  const model = named.fields['model']
  if (typeof model === 'string' && !conversing(named)) return null
  return live({ ...access, model: typeof model === 'string' ? model : null })
}

export function askDecisionsRoute<P>(
  decisions: LoopNamedCalls<P>['decisions'],
  access: Access<P>,
  named: LoopNamedCall,
): ReturnType<NonNullable<LoopNamedCalls<P>['decisions']>> | null {
  if (named.command !== 'decide') return null
  const model = named.fields['model']
  if (typeof model === 'string' && model !== '') return null
  if (decisions === undefined)
    return Promise.resolve({
      ok: { kind: 'refused', text: 'no decisions model can be chosen now: the call names none.' },
    })
  return decisions(access)
}

export const routedTo = (named: LoopNamedCall, route: string): LoopNamedCall => ({
  ...named,
  fields: { ...named.fields, model: route },
})
