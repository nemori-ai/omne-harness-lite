import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Adoption } from '@omne-harness/session-contract'

const text = z.string().min(1)
const revision = z.string().regex(/^(0|[1-9][0-9]*)$/)
const adoption = z
  .strictObject({ owner: text, name: text, revision: text, digest: text })
  .readonly()
const evidence = z
  .strictObject({ owner: text, record: text, revision: text, digest: text })
  .readonly()
const plainPolicy = <const K extends readonly [string, ...string[]]>(onAsk: K) =>
  z.strictObject({ onAsk: z.enum(onAsk), denial: z.literal('nobody-to-ask').optional() }).readonly()
const policy = z.union([
  plainPolicy(['deny', 'ask-human', 'skip-ask']),
  z
    .strictObject({
      onAsk: z.literal('review'),
      undecided: plainPolicy(['deny', 'ask-human']),
    })
    .readonly(),
])
const inquiry = z
  .strictObject({
    policy,
    source: evidence,
    translation: adoption,
  })
  .readonly()
const interaction = z
  .strictObject({
    attendance: z.enum(['attended', 'unattended']),
    child: z.boolean(),
    deepest: z.boolean(),
    humanInteraction: z.boolean(),
    source: evidence,
    translation: adoption,
  })
  .readonly()
const closed = z.strictObject({ tool: text, command: text.nullable(), reason: text }).readonly()
export type ClosedCommand = z.infer<typeof closed>
const basis = z
  .strictObject({
    tenant: text,
    session: text,
    sessionRevision: revision,
    permissionRevision: revision,
    permissionSource: evidence,
  })
  .readonly()

export const sessionInquirySchema = z.strictObject({ inquiry, basis }).readonly()
export type SessionInquiryView = z.infer<typeof sessionInquirySchema>

export const sessionInteractionSchema = z.strictObject({ interaction, basis }).readonly()
export type SessionInteractionView = z.infer<typeof sessionInteractionSchema>

export const sessionModesPublicationSchema = z
  .strictObject({
    modes: z
      .strictObject({
        permission: z.enum(['never', 'auto_permission', 'bypass-permissions']),
        environment: adoption,
        collaboration: z.enum(['co-work', 'auto-drive']),
      })
      .readonly(),
    inquiry,
    interaction,
    /** The commands of the tools the session keeps that a call would be refused now, each with why. */
    closed: z.array(closed).readonly(),
    basis,
  })
  .readonly()
export type SessionModesPublication = z.infer<typeof sessionModesPublicationSchema>

export const SESSION_MODES_PUBLICATION: Adoption = Object.freeze({
  owner: '@omne-harness/session-adapters',
  name: 'session.modes-publication',
  revision: '5',
  digest: `sha256:${createHash('sha256')
    .update(JSON.stringify(z.toJSONSchema(sessionModesPublicationSchema)))
    .digest('hex')}`,
})

/** The block as sessions created before an inquiry could be looked at first registered it. */
export const SESSION_MODES_PUBLICATION_BEFORE_REVIEW: Adoption = Object.freeze({
  owner: SESSION_MODES_PUBLICATION.owner,
  name: SESSION_MODES_PUBLICATION.name,
  revision: '4',
  digest: 'sha256:eb314763e298081c016dab920997552bbd70d8edc42d556a05beab9cf3bf8a56',
})

/** The block as sessions created before it listed the closed commands registered it. */
export const SESSION_MODES_PUBLICATION_BEFORE_CLOSED: Adoption = Object.freeze({
  owner: SESSION_MODES_PUBLICATION.owner,
  name: SESSION_MODES_PUBLICATION.name,
  revision: '3',
  digest: 'sha256:055b9d5c0c9a94dc65477960f3bd03410396a3d499158b88bf3eaa463f95cdfe',
})
