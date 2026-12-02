import {
  NO_CONTRIBUTION,
  settledOnWake,
  type Asker,
  type Availability,
  type ResourceKind,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import type { MediaFacts } from '@omne-harness/media-contract'

export const MEDIA_OBJECT_KIND = 'media.object'

export type MediaObjectLook =
  | Readonly<{ kind: 'found'; mediaType: string; facts: MediaFacts; name?: string }>
  | Readonly<{ kind: 'not-found' }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What the kind asks of media: the object this reference text names in the asker's tenant, now. Absent, of another tenant and being deleted are one answer. */
export type MediaMemberPorts = Readonly<{
  look(asker: Asker, reference: string): Promise<MediaObjectLook>
}>

type Look =
  | Readonly<{ state: 'found'; mediaType: string; facts: MediaFacts; name?: string }>
  | Readonly<{ state: 'not-found' }>
  | Readonly<{ state: 'basis-unavailable'; reason: string }>

const NOT_FOUND = 'no such media object, or you may not see it'
const WRITTEN =
  'a media object by its content reference written as one line of JSON, no scope; write the reference an upload answered as it is: {"kind":"media.object","identity":"{\\"storage\\":\\"local\\",\\"key\\":\\"…\\",\\"mediaType\\":\\"image/png\\",\\"bytes\\":\\"2048\\",\\"digest\\":\\"sha256:…\\"}"}'
const NO_OPERATION =
  'a media object is seen where it is shown, on the DRB page and on the canvas; no command reads one by its reference'

async function lookAt(ports: MediaMemberPorts, ref: ResourceRef, asker: Asker): Promise<Look> {
  if (ref.scope !== undefined) return { state: 'not-found' }
  const look = await ports.look(asker, ref.identity).catch(
    (error: unknown) =>
      ({
        kind: 'unavailable',
        reason: `media could not be asked: ${error instanceof Error ? error.message : 'it threw'}`,
      }) as const,
  )
  if (look.kind === 'unavailable') return { state: 'basis-unavailable', reason: look.reason }
  if (look.kind === 'not-found') return { state: 'not-found' }
  const { kind: _kind, ...found } = look
  return { state: 'found', ...found }
}

function described(found: Extract<Look, { state: 'found' }>): string {
  const { facts, mediaType } = found
  if (facts.kind === 'image') return `图片 ${mediaType} ${facts.widthPixels}×${facts.heightPixels}`
  if (facts.kind === 'voice') return `语音 ${mediaType} ${Math.round(facts.durationMs / 1000)} 秒`
  return `文件 ${mediaType}`
}

function available(look: Look): Availability {
  if (look.state === 'found') return { state: 'ready' }
  return look.state === 'not-found' ? { state: 'unavailable', reason: NOT_FOUND } : look
}

/** The DRB resource kind `media.object`: one media object of the asker's tenant. A DRB that has it as a member does not hold it. */
export function createMediaObjectKind(ports: MediaMemberPorts): ResourceKind {
  return {
    title: '媒体对象',
    reference: WRITTEN,
    async resolve(ref, asker) {
      const look = await lookAt(ports, ref, asker)
      if (look.state !== 'found') return look
      const describe = described(look)
      return { state: 'found', title: look.name ?? describe, describe }
    },
    availability: async (ref, asker) => available(await lookAt(ports, ref, asker)),
    operations: async () => ({ state: 'unsupported', reason: NO_OPERATION }),
    changes: async () => ({
      state: 'query-only',
      how: 'show reads it again; the bytes of a media object never change',
    }),
    contributes: async () => NO_CONTRIBUTION,
    async settle(ref, event, _drb, asker) {
      return event === 'wake'
        ? settledOnWake(available(await lookAt(ports, ref, asker)))
        : { state: 'done' }
    },
  }
}
