import { createHash } from 'node:crypto'
import type { JsonValue } from '@omne-harness/json-text'
import type { EndpointRef, EventType } from '@omne-harness/mcp-contract'
import {
  attributeNameSchema,
  eventTypeNameSchema,
  sourceNameSchema,
  type AttributeDeclaration,
  type EventTypeDeclaration,
  type EventTypeName,
  type SourceDeclaration,
  type SourceName,
} from '@omne-harness/notification-contract'

export const MCP_EVENT_TROUBLES_KEY = 'mcp.event-troubles'
export const SOURCE_DOWN = eventTypeNameSchema.parse('omne.source-down')
export const GAP = eventTypeNameSchema.parse('omne.gap')

const OWN_PREFIX = 'omne.'
const SLUG_MAX = 60
const TEXT_MAX = 200
const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('')
const digest = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8)

function slug(text: string): string {
  const plain = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/u, '')
  return /^[a-z]/u.test(plain) ? plain : `e${plain === '' ? '' : `-${plain}`}`
}

/** The source an endpoint is: named by what holds it, so a holding that goes takes its subscriptions with it. */
export function sourceNameOf(ref: EndpointRef): SourceName {
  return sourceNameSchema.parse(`mcp.${slug(ref.name)}-${digest(`${ref.holding}\n${ref.name}`)}`)
}

/** A peer's name of an event kind as Notification writes one: kept when it already is one, else rewritten and told apart by a digest. */
export function typeNameOf(name: string): EventTypeName {
  const kept = eventTypeNameSchema.safeParse(name)
  if (kept.success && !name.startsWith(OWN_PREFIX)) return kept.data
  return eventTypeNameSchema.parse(`${slug(name)}-x${digest(name)}`)
}

/** A kind the peer only calls back for cannot be subscribed to from here, so it is not offered. */
export const offered = (types: readonly EventType[]): readonly EventType[] =>
  types.filter(type => type.delivery.includes('push') || type.delivery.includes('poll'))

const memberOf = (value: JsonValue | undefined, key: string): JsonValue | undefined =>
  value?.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined

/** The text parameters of a subscription to the kind, named as an attribute is: the peer filters on them. */
export function attributesOf(type: EventType): readonly AttributeDeclaration[] {
  const properties = memberOf(type.inputSchema, 'properties')
  if (properties?.kind !== 'object') return []
  return properties.entries.flatMap(({ key, value }) => {
    const declared = memberOf(value, 'type')
    const text = declared?.kind === 'string' && declared.value === 'string'
    return text && attributeNameSchema.safeParse(key).success
      ? [{ name: key, label: clip(key, 100), atSource: true }]
      : []
  })
}

function eventOf(endpoint: string, type: EventType): EventTypeDeclaration {
  const told = clip(type.description.untrusted.trim(), TEXT_MAX)
  const attributes = attributesOf(type)
  return {
    name: typeNameOf(type.name),
    label: clip(type.name, 100),
    description: `MCP 接入点 ${endpoint} 的事件「${clip(type.name, 100)}」，内容来自系统外面。${told === '' ? '' : `对端自己的说明（不可信）：${told}`}`,
    kind: { kind: 'event' },
    subject: { presence: 'none', hint: '' },
    subscribable: ['person', 'agent'],
    nameable: [],
    defaults: { person: 'weak', agent: 'off' },
    external: true,
    ...(attributes.length === 0 ? {} : { attributes }),
  }
}

function standingOf(
  name: EventTypeName,
  label: string,
  description: string,
  person: 'strong' | 'weak',
): EventTypeDeclaration {
  return {
    name,
    label,
    description,
    kind: { kind: 'standing', binding: MCP_EVENT_TROUBLES_KEY },
    subject: { presence: 'required', hint: '哪一类事件，写对端给它的名字' },
    subscribable: ['person', 'agent'],
    nameable: [],
    defaults: { person, agent: 'off' },
    external: false,
  }
}

/** An endpoint that offers events as a source: its kinds as the peer names them, and the two things that can be wrong with them. */
export function sourceOf(ref: EndpointRef, types: readonly EventType[]): SourceDeclaration {
  return {
    name: sourceNameOf(ref),
    label: clip(ref.name, 100),
    types: [
      ...offered(types).map(type => eventOf(ref.name, type)),
      standingOf(
        SOURCE_DOWN,
        '信源断了',
        '这个接入点的一类事件有人订着，而向对端的订阅在等连接、被对端终止了或订不上。连接回来、重新订上之后这一条就没了。',
        'strong',
      ),
      standingOf(
        GAP,
        '漏了一段',
        '这个接入点的一类事件中间可能漏了几件：对端说跳过了，或留存到了上限。这类事件再来一件，或订阅结束，这一条就没了。',
        'weak',
      ),
    ],
  }
}
