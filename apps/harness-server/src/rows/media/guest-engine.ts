import {
  holdEngine,
  type ConverterEngine,
  type EngineInput,
  type EngineOutput,
  type HeldEngine,
} from '@omne-harness/media-contract'
import type { GuestForm } from '@omne-harness/plugin-host-local'

type Ports = Readonly<{ ports: Readonly<Record<string, unknown>> }>
type GuestConvert = (
  input: Pick<EngineInput, 'parameters'> &
    Readonly<{ media: Readonly<{ mediaType: string; bytes: number; content: Uint8Array }> }>,
  host: Ports,
) => Promise<EngineOutput>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** How the code of a plugin becomes an engine: held as an engine of the deployment is, never handed who converts. */
/** The whole medium, its parts in order: what the code of a plugin is given, for it reads data and no host object. */
async function whole(media: Readonly<{ open(): AsyncIterable<Uint8Array> }>): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const part of media.open()) parts.push(part)
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.byteLength
  }
  return out
}

export const engineGuestForm: GuestForm = (made, context): HeldEngine => {
  const declaration = isRecord(made) ? made['declaration'] : undefined
  const convert = isRecord(made) ? made['convert'] : undefined
  if (!isRecord(declaration) || typeof convert !== 'function')
    throw new TypeError('the code gives { declaration, convert }')
  if (declaration['name'] !== context.key)
    throw new TypeError(`the name of the engine is not its key ${JSON.stringify(context.key)}`)
  const traced = <T>(run: () => T): T =>
    context.within === undefined ? run() : context.within(run)
  const engine: ConverterEngine = {
    declaration: declaration as unknown as ConverterEngine['declaration'],
    async convert({ access, media, parameters, signal }) {
      if (signal.aborted) return { kind: 'failed', reason: 'unavailable' }
      const bound = context.bind(access.principal)
      try {
        const content = await whole(media)
        if (signal.aborted) return { kind: 'failed', reason: 'unavailable' }
        const given = {
          media: { mediaType: media.mediaType, bytes: media.bytes, content },
          parameters,
        }
        return await traced(() => (convert as GuestConvert)(given, { ports: bound.ports }))
      } finally {
        bound.close()
      }
    },
  }
  return holdEngine(engine)
}

export const ENGINES_GIVES =
  '{ declaration, convert }: declaration is { name: the key, revision, accepts: media types such as text/plain or audio/*, maxBytes, egress: { kind: in-process | host | remote, destination }, concurrency, parameters: a JSON Schema }. convert({ media, parameters }, { ports }) reads the bytes of the medium, all of them, from media.content (no host AbortSignal crosses into the guest) and answers { kind: converted, text, derived: [] }, { kind: inconvertible } or { kind: failed, reason: unavailable | error }. It is lent to one conversion at a time; never who converts.'

export const ENGINES_EXAMPLE = [
  '{"point":"media.engines","key":"notes-text","module":"engine.js","export":"engine"}',
  'engine.js:',
  'const declaration = {',
  '  name: "notes-text",',
  '  revision: "1",',
  '  accepts: ["text/plain"],',
  '  maxBytes: 1048576,',
  '  egress: { kind: "in-process" },',
  '  concurrency: 1,',
  '  parameters: {},',
  '}',
  'export function engine() {',
  '  return {',
  '    declaration,',
  '    convert: async ({ media }) => ({',
  '      kind: "converted",',
  '      text: new TextDecoder().decode(media.content),',
  '      derived: [],',
  '    }),',
  '  }',
  '}',
].join('\n')
