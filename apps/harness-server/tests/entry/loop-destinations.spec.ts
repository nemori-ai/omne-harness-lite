import { describe, expect, it } from 'vitest'
import { dispatchIdOf } from '@omne-harness/dispatch'
import { sessionRefSchema, tenantIdSchema, type DispatchId } from '@omne-harness/dispatch-contract'
import { sessionOfDispatch } from '@omne-harness/dispatch-session'
import type { ToolCallId } from '@omne-harness/tool-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { sessionWorkIssuerOf } from '../../src/entry/principals.ts'
import { createLoopDestinations } from '../../src/entry/loop-destinations.ts'
import { releaseFixture } from '../rows/tool-host/support.ts'
import { fixtureTenant, okOf } from './support.ts'

const TENANT = fixtureTenant('a')
const CALL = 'call-dispatching' as ToolCallId
const DISPATCH = { command: 'dispatch', intent: 'hand it on', params: { mode: 'delegate' } }

async function world() {
  const fixture = await releaseFixture()
  const issue = sessionWorkIssuerOf(fixture.env)
  const principal = okOf(issue({ tenant: TENANT, session: 'ses-a' }), 'issue')
  const other = okOf(issue({ tenant: fixtureTenant('b'), session: 'ses-b' }), 'issue B')
  const destinations = createLoopDestinations(() => fixture.root.get('principalVerifier'))
  const of = (tool: string, given: unknown, who: unknown = principal) =>
    destinations.of({ principal: who, tenant: TENANT, tool, arguments: given as never, call: CALL })
  return { of, other }
}

describe('where a call of a loop went in the background (C209)', () => {
  it('names the dispatch and its session for a dispatch, as Dispatch names them from the dispatching session and the call', async () => {
    const { of } = await world()
    const told = okOf(await of('Agents', DISPATCH), 'of') as {
      dispatch: DispatchId
      session: string
    }
    const encoded = tenantCodec.encode(TENANT)
    if (!encoded.ok) throw new Error('fixture: the tenant does not encode')
    const tenant = tenantIdSchema.parse(encoded.value)
    expect(told.dispatch).toBe(dispatchIdOf(tenant, sessionRefSchema.parse('ses-a'), CALL))
    expect(told.session).toBe(sessionOfDispatch(tenant, told.dispatch))
  })

  it('names them the same way for the run of a workflow: it is a dispatch too (C309)', async () => {
    const { of } = await world()
    const run = { command: 'run', intent: 'run workflow triage', params: { name: 'triage' } }
    const told = okOf(await of('DynamicWorkflow', run), 'of') as { dispatch: DispatchId }
    const encoded = tenantCodec.encode(TENANT)
    if (!encoded.ok) throw new Error('fixture: the tenant does not encode')
    const tenant = tenantIdSchema.parse(encoded.value)
    expect(told.dispatch).toBe(dispatchIdOf(tenant, sessionRefSchema.parse('ses-a'), CALL))
    expect(okOf(await of('DynamicWorkflow', { ...run, command: 'stop' }), 'stop')).toBeNull()
    expect(okOf(await of('Agents', run), 'agents run')).toBeNull()
  })

  it('tells nothing of another tool, another command, or a principal that is no session of the tenant', async () => {
    const { of, other } = await world()
    expect(okOf(await of('Shell', DISPATCH), 'shell')).toBeNull()
    expect(okOf(await of('Agents', { ...DISPATCH, command: 'withdraw' }), 'withdraw')).toBeNull()
    expect(okOf(await of('Agents', [DISPATCH]), 'list')).toBeNull()
    expect(okOf(await of('Agents', DISPATCH, other), 'other')).toBeNull()
  })

  it('answers unavailable while the principal cannot be verified', async () => {
    const told = await createLoopDestinations(() => undefined).of({
      principal: null,
      tenant: TENANT,
      tool: 'Agents',
      arguments: DISPATCH,
      call: CALL,
    })
    expect(told).toMatchObject({ failure: { kind: 'unavailable' } })
  })
})
