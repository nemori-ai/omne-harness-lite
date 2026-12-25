import {
  findEventType,
  subjectAccepted,
  type EventTypeDeclaration,
  type SourceLookup,
} from './declarations.ts'
import {
  recipientKey,
  sameRecipient,
  type EventFacts,
  type RecipientRef,
  type SendRequest,
} from './values.ts'

export type SendLimits = Readonly<{ bodyLength: number; causalDepth: number }>
export type AuthorityAnswer = 'allowed' | 'denied' | 'unavailable'

/** Whether a named recipient may be a recipient in this tenant, as the authority answered. */
export type NamedCheck = Readonly<{ recipient: RecipientRef; admissible: AuthorityAnswer }>

export type SendFacts = Readonly<{ event: EventFacts }>

export type SendRefusal =
  | 'too-large'
  | 'not-permitted'
  | 'conflict'
  | 'unknown-event-type'
  | 'standing-type'
  | 'invalid-subject'
  | 'undeclared-attribute'
  | 'naming-not-allowed'
  | 'recipient-not-admissible'
  | 'causal-depth-exceeded'

export type SendPrecheck =
  | Readonly<{ kind: 'proceed' }>
  | Readonly<{ kind: 'refused'; reason: SendRefusal; limit?: number }>
  | Readonly<{ kind: 'basis-unavailable' }>

/** `recalled` carries the earlier send as the caller knows it. */
export type SendDecision<K extends SendFacts = SendFacts> =
  | Readonly<{ kind: 'proceed'; declared: EventTypeDeclaration }>
  | Readonly<{ kind: 'recalled'; known: K }>
  | Readonly<{ kind: 'refused'; reason: SendRefusal }>
  | Readonly<{ kind: 'basis-unavailable' }>

export function precheckSend(
  request: SendRequest,
  authority: AuthorityAnswer,
  limits: SendLimits,
): SendPrecheck {
  if (request.event.content.body.length > limits.bodyLength)
    return { kind: 'refused', reason: 'too-large', limit: limits.bodyLength }
  if (authority === 'denied') return { kind: 'refused', reason: 'not-permitted' }
  if (authority === 'unavailable') return { kind: 'basis-unavailable' }
  return { kind: 'proceed' }
}

function sendFingerprint(event: EventFacts): string {
  const { type, subject, content, named, replaceKey } = event
  const attributes = Object.entries(event.attributes ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))
  return JSON.stringify([
    type,
    subject,
    [...new Set(event.alsoAbout ?? [])].sort(),
    attributes,
    content.title,
    content.body,
    content.locator === null ? null : [content.locator.kind, content.locator.ref],
    named.map(recipientKey),
    replaceKey,
  ])
}

/** Two sends under one identity are the same send when type, objects, attributes, content, naming and replace key agree. */
export function sameSend(a: EventFacts, b: EventFacts): boolean {
  return sendFingerprint(a) === sendFingerprint(b)
}

type Refusal = Readonly<{ kind: 'refused'; reason: SendRefusal }>
type Unavailable = Readonly<{ kind: 'basis-unavailable' }>
const refuse = (reason: SendRefusal): Refusal => ({ kind: 'refused', reason })

/** Step four: the type is declared, happens once, every object fits its notation and every attribute is declared. */
function checkDeclared(
  source: SourceLookup,
  event: EventFacts,
): Readonly<{ kind: 'declared'; declared: EventTypeDeclaration }> | Refusal | Unavailable {
  if (source.kind !== 'registered') return { kind: 'basis-unavailable' }
  const declared = findEventType(source.declaration, event.type)
  if (declared === null) return refuse('unknown-event-type')
  if (declared.kind.kind === 'standing') return refuse('standing-type')
  if (!subjectAccepted(declared.subject, event.subject)) return refuse('invalid-subject')
  if (!(event.alsoAbout ?? []).every(each => subjectAccepted(declared.subject, each)))
    return refuse('invalid-subject')
  const attributes = new Set((declared.attributes ?? []).map(each => each.name))
  if (!Object.keys(event.attributes ?? {}).every(name => attributes.has(name)))
    return refuse('undeclared-attribute')
  return { kind: 'declared', declared }
}

/** Step five: every named recipient is of an allowed kind and admissible in this tenant. */
function checkNamed(
  event: EventFacts,
  declared: EventTypeDeclaration,
  named: readonly NamedCheck[],
): Refusal | Unavailable | null {
  for (const recipient of event.named) {
    if (!declared.nameable.includes(recipient.kind)) return refuse('naming-not-allowed')
    const check = named.find(entry => sameRecipient(entry.recipient, recipient))
    if (check === undefined || check.admissible === 'denied')
      return refuse('recipient-not-admissible')
    if (check.admissible === 'unavailable') return { kind: 'basis-unavailable' }
  }
  return null
}

/** Recall comes before the source lookup: an accepted send is recalled after its source is gone. */
export function decideSend<K extends SendFacts>(
  known: K | null,
  request: SendRequest,
  source: SourceLookup,
  named: readonly NamedCheck[],
  limits: SendLimits,
): SendDecision<K> {
  const { event } = request
  if (known !== null)
    return sameSend(known.event, event) ? { kind: 'recalled', known } : refuse('conflict')
  const type = checkDeclared(source, event)
  if (type.kind !== 'declared') return type
  const naming = checkNamed(event, type.declared, named)
  if (naming !== null) return naming
  if (event.origin !== null && event.origin.depth > limits.causalDepth)
    return refuse('causal-depth-exceeded')
  return { kind: 'proceed', declared: type.declared }
}
