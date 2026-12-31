import type {
  AccessContribution,
  AnswerOf,
  LoginIdentity,
} from '@omne-harness/access-cordis-contract'
import type { PackageReader } from '@omne-harness/assets'
import type { AssetsProtocol } from '@omne-harness/assets-protocol'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { AuthorAsker, AuthorQuestions, Said, TargetTenantPrincipals } from './ports.ts'

type Operations = AssetsProtocol['operations']
type AuthorHandlers = Pick<
  AccessContribution<AssetsProtocol>['operations'],
  'ask-extensions' | 'read-package'
>

/** The most bytes one part of a file carries. */
const PART_BYTES = 262_144

const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const DENIED = Object.freeze({ outcome: 'denied' as const })
const NOT_FOUND = Object.freeze({ outcome: 'not-found' as const, body: {} })
const GONE = Object.freeze({ kind: 'unavailable' as const })

async function askerOf(
  principals: TargetTenantPrincipals,
  login: LoginIdentity,
  tenant: TenantId,
): Promise<AuthorAsker | typeof DENIED | typeof UNAVAILABLE> {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) throw new TypeError('assets-access: tenant is not a minted TenantId')
  const issued = await principals
    .actingFor(login, text.value)
    .catch(() => ({ refused: 'basis-unavailable' as const }))
  if ('refused' in issued) return issued.refused === 'denied' ? DENIED : UNAVAILABLE
  return { principal: issued.ok, tenant: text.value }
}

async function partOf(
  from: PackageReader,
  path: string | undefined,
  offset: number,
  version: string,
): Promise<AnswerOf<Operations['read-package']>> {
  const listed = await from.manifest()
  if ('failure' in listed) return UNAVAILABLE
  const { entries } = listed.ok
  if (path === undefined)
    return {
      outcome: 'succeeded',
      body: {
        kind: 'files',
        version,
        entries: entries.map(({ path: at, bytes, digest }) => ({ path: at, bytes, digest })),
      },
    }
  const entry = entries.find(each => each.path === path)
  if (entry === undefined || offset > entry.bytes) return NOT_FOUND
  const opened = await from.open(entry.path, entry.digest)
  if ('failure' in opened) return UNAVAILABLE
  const end = Math.min(offset + PART_BYTES, opened.ok.byteLength)
  return {
    outcome: 'succeeded',
    body: {
      kind: 'part',
      part: opened.ok.slice(offset, end),
      next: end < opened.ok.byteLength ? end : null,
    },
  }
}

function told(answer: Said): AnswerOf<Operations['ask-extensions']> {
  if (answer.kind === 'said') return { outcome: 'succeeded', body: { text: answer.text } }
  if (answer.kind === 'refused') return { outcome: 'invalid', body: { text: answer.text } }
  return UNAVAILABLE
}

/** What an author outside asks: the questions the agents ask through their tool, and the files that tool would export. */
export function authorOperations(
  principals: TargetTenantPrincipals,
  questions: AuthorQuestions | undefined,
): AuthorHandlers {
  return {
    async 'ask-extensions'(call, { tenant, command, params, upload }) {
      const asker = await askerOf(principals, call.principal, tenant)
      if ('outcome' in asker) return asker
      if (questions === undefined) return UNAVAILABLE
      return told(await questions.ask(asker, { command, params, upload }).catch(() => GONE))
    },
    async 'read-package'(call, { tenant, category, name, path, offset = 0 }) {
      const asker = await askerOf(principals, call.principal, tenant)
      if ('outcome' in asker) return asker
      if (questions === undefined) return UNAVAILABLE
      const held = await questions.package(asker, { category, name }).catch(() => GONE)
      if (held.kind === 'package')
        return partOf(held.from, path, offset, held.version).catch(() => UNAVAILABLE)
      if (held.kind === 'refused') return { outcome: 'invalid', body: { text: held.text } }
      return UNAVAILABLE
    },
  }
}
