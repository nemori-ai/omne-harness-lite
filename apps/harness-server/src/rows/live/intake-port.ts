import {
  isIntakeSourceName,
  type IntakeGive,
  type IntakeGiven,
  type SessionId,
  type TenantId,
} from '@omne-harness/live-contract'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortFactory } from '@omne-harness/plugin-protocol'

export const INTAKE_PORT = 'intake'

export type IntakePortDeps = Readonly<{
  give(input: IntakeGive): Promise<IntakeGiven>
  /** Whether the one item of this source the tenant reads now was put by this plugin. */
  declaredBy(tenant: string, source: string, plugin: string): boolean
  /** The account of a principal that is a person of the tenant; undefined for any other. */
  accountOf(principal: unknown): string | undefined
}>

const SHAPE = 'the input is { source, session, entry, request }'
const NO_PERSON = 'no-call: this session has no call open that the caller is in'
const text = (value: unknown): value is string => typeof value === 'string' && value !== ''
const refused = (reason: string): PortAnswer => ({ outcome: 'refused', reason })

function said(given: IntakeGiven): PortAnswer {
  switch (given.kind) {
    case 'accepted':
      return { outcome: 'done', value: null }
    case 'refused':
      return refused(`${given.why}: ${given.detail}`)
    case 'too-fast':
      return refused(`too-fast: wait ${String(given.waitMs)} ms`)
    case 'unknown':
      return { outcome: 'unknown' }
    case 'unavailable':
      return { outcome: 'unavailable', reason: 'Live cannot answer now' }
  }
}

/** Live's intake lent to plugins: one entry into the call open in a session, under a source this plugin put, as the caller. */
export function intakePort(deps: IntakePortDeps): PortFactory<PortCaller> {
  return ({ principal, tenant, plugin }) => ({
    async give(input) {
      if (typeof input !== 'object' || input === null || Array.isArray(input))
        return refused(`invalid: ${SHAPE}`)
      const { source, session, entry, request } = input as Readonly<Record<string, unknown>>
      if (typeof source !== 'string' || !isIntakeSourceName(source))
        return refused('invalid: source is <domain>.<name>')
      if (!deps.declaredBy(tenant, source, plugin))
        return refused(
          `not-its-source: ${source} is not a source ${plugin} put on live.intake-sources`,
        )
      if (!text(session)) return refused('invalid: session is the id of a session')
      if (!text(request)) return refused('invalid: request is a text that is not empty')
      const member = deps.accountOf(principal)
      if (member === undefined) return refused(NO_PERSON)
      const give = { source, member, entry, request }
      return said(
        await deps.give({ ...give, tenant: tenant as TenantId, session: session as SessionId }),
      )
    },
  })
}

export const intakePortEntry = (deps: IntakePortDeps) => ({
  point: PORTS_POINT,
  key: INTAKE_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${INTAKE_PORT}@live`,
  item: {
    make: intakePort(deps),
    methods: {
      give: {
        takes: {
          kind: 'object',
          fields: {
            source: {
              shape: { kind: 'text' },
              says: 'a source this plugin put on live.intake-sources and that is on in the call',
            },
            session: { shape: { kind: 'text' } },
            entry: {
              shape: {
                kind: 'object',
                fields: {
                  text: { shape: { kind: 'text' } },
                  contents: { shape: { kind: 'json' }, optional: true },
                  wake: { shape: { kind: 'boolean' }, optional: true },
                  quiet: { shape: { kind: 'boolean' }, optional: true },
                },
              },
              says: 'one entry, as a source gives it',
            },
            request: {
              shape: { kind: 'text' },
              says: 'the same request is the same entry: hand it again with it when the answer was unknown',
            },
          },
        },
        says: 'one entry handed at once into the call open in this session, as the person who calls',
        answers:
          'done when the entry was taken; refused with a reason that starts with its kind: not-its-source, no-call (this session has no call open that the caller is in), source-off, invalid (with what is wrong with the entry), or too-fast: wait <n> ms (nothing was taken: hand it again after that long, or put it into your next entry); unknown; unavailable. When wrapping ports.intake.give in a tool, preserve the exact { outcome, reason } (including the hyphenated "no-call" code) in your returned JSON so callers can tell no-call from other refusals.',
      },
    },
    example:
      '{"port": "intake", "method": "give", "input": {"source": "notes.desk", "session": "ses_…", "entry": {"text": "the meeting started"}, "request": "give-1"}}',
  } satisfies PortItem,
})
