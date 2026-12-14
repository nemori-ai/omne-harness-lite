import {
  CardRefSchema,
  FormFieldNameSchema,
  OperationRefSchema,
  type FormSecretKeeper,
  type FormSecretKey,
} from '@omne-harness/human-intervention'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  CUSTODIAN_SECRET_MAX_LENGTH,
  parseSecretText,
  type SecretBindingKey,
  type SecretCustodyManagement,
  type SecretCustodyUse,
  type SecretListCursor,
} from '@omne-harness/settings'

/** What human intervention declares as a trusted custodian: the values of the secret fields of its form cards. */
export const FORM_SECRET_OWNER = 'human-intervention-form'
export const FORM_SECRET_PURPOSE = 'hitl-form-secret'
const LIST_PAGE = 200

export type FormCustody = Pick<SecretCustodyManagement, 'bind' | 'unbind' | 'list'> &
  Pick<SecretCustodyUse, 'use'>

// The custody trims a secret and refuses control characters. A form value is kept as the person typed it, so it
// goes in as a JSON string: the quotes stop the trim and every control character is escaped.
const encodeText = (text: string) => JSON.stringify(text).replaceAll('\u007f', '\\u007f')
function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
function decodeText(stored: string): string | undefined {
  const text = parsed(stored)
  return typeof text === 'string' ? text : undefined
}

/** The custody of one tenant's form secrets. The tenant is the scope of every binding; a key of another tenant is no key here. */
export function formSecretKeeper(
  custody: () => FormCustody | undefined,
  tenant: Readonly<{ id: TenantId; text: string }>,
): FormSecretKeeper {
  const scope = { layer: 'tenant', tenant: tenant.id } as const
  const own = ({ card, submission }: FormSecretKey) =>
    card.request.tenantRef === tenant.text && submission.tenantRef === tenant.text
  const bindingOf = ({ card, field, submission }: FormSecretKey): SecretBindingKey => ({
    scope,
    target: {
      owner: FORM_SECRET_OWNER,
      key: JSON.stringify([
        card.request.requestId,
        card.cardId,
        field,
        submission.actorRef,
        submission.operationId,
      ]),
    },
    purpose: FORM_SECRET_PURPOSE,
  })
  function keyOf(target: string): FormSecretKey | undefined {
    const parts = parsed(target)
    if (!Array.isArray(parts)) return undefined
    const [requestId, cardId, name, actorRef, operationId] = parts as readonly unknown[]
    const card = CardRefSchema.safeParse({ request: { tenantRef: tenant.text, requestId }, cardId })
    const field = FormFieldNameSchema.safeParse(name)
    const submission = OperationRefSchema.safeParse({
      tenantRef: tenant.text,
      actorRef,
      operationId,
    })
    return card.success && field.success && submission.success
      ? { card: card.data, field: field.data, submission: submission.data }
      : undefined
  }
  // The custody is taken at each call. While it is away nothing was done; a call that threw may have done its work.
  const attempt = <T, Away, Thrown = Away>(
    work: (store: FormCustody) => T,
    away: Away,
    thrown: Away | Thrown = away,
  ): T | Away | Thrown => {
    const store = custody()
    if (store === undefined) return away
    try {
      return work(store)
    } catch {
      return thrown
    }
  }

  return {
    async put(key, text) {
      const secret = parseSecretText(encodeText(text), CUSTODIAN_SECRET_MAX_LENGTH)
      if (!own(key) || !secret.ok) return 'not-written'
      const written = attempt(
        store => store.bind(bindingOf(key), secret.value, null),
        'not-written' as const,
        'unconfirmed' as const,
      )
      return written === 'denied' ? 'not-written' : written
    },
    async take(key) {
      if (!own(key)) return 'absent'
      const used = attempt(store => store.use(bindingOf(key)), 'unavailable' as const)
      if (used === 'missing') return 'absent'
      const text = typeof used === 'object' ? decodeText(used.value) : undefined
      return text === undefined ? 'unavailable' : { kind: 'secret', text }
    },
    async remove(key) {
      if (!own(key)) return 'absent'
      const removed = attempt(store => store.unbind(bindingOf(key)), 'unconfirmed' as const)
      return removed === 'removed' || removed === 'absent' ? removed : 'unconfirmed'
    },
    async held() {
      const keys: FormSecretKey[] = []
      let after: SecretListCursor | null = null
      do {
        const page = attempt(store => store.list(scope, after, LIST_PAGE), 'unavailable' as const)
        if (typeof page === 'string') return 'unavailable'
        for (const { target, purpose } of page.entries) {
          const key =
            target.owner === FORM_SECRET_OWNER && purpose === FORM_SECRET_PURPOSE
              ? keyOf(target.key)
              : undefined
          if (key !== undefined) keys.push(key)
        }
        after = page.next
      } while (after !== null)
      return keys
    },
  }
}
