import type { Context } from '@deepseek-ai/cordis'
import type { InconvertibleReason } from '@omne-harness/content-block'
import { mediaEnginesKey } from '@omne-harness/media-cordis-contract/cordis'
import type { EngineOutput } from '@omne-harness/media-contract'
import type { CallAccess } from '@omne-harness/tool-contract/provider'
import type { BodyReader } from '@omne-harness/tool-host-local/web'
import { createHash } from 'node:crypto'

const PDF = 'application/pdf'
const PDF_ENGINE = 'pdf.extract-text'
const PDF_MAX_BYTES = 50 * 1024 * 1024

const NO_TEXT: Readonly<Record<InconvertibleReason, string>> = {
  encrypted: 'it asks for a password',
  damaged: 'it is damaged',
  'no-text': 'its pages are pictures and hold no text',
  'too-large': 'it is too large to be taken apart',
}

const readAs = (output: EngineOutput) => {
  if (output.kind === 'converted') return { text: output.text }
  if (output.kind === 'inconvertible' && output.reason !== undefined)
    return { problem: NO_TEXT[output.reason] }
  return { problem: 'its text could not be taken out' }
}

/** What a fetched page that is not text is read by: a PDF by the converter engine of this process, so its content goes nowhere else. */
export function pageReaders(
  ctx: Context,
  { tenant, principal }: Pick<CallAccess<unknown>, 'tenant' | 'principal'>,
): Readonly<Record<string, BodyReader>> {
  return {
    [PDF]: {
      maxBytes: PDF_MAX_BYTES,
      async read(body, signal) {
        const lease = ctx.get(mediaEnginesKey, false)?.borrow(PDF_ENGINE, tenant)
        if (!lease) return { problem: 'nothing here takes the text out of one' }
        try {
          const digest = createHash('sha256').update(body).digest('hex')
          const reference = {
            storage: 'web',
            key: digest,
            mediaType: PDF,
            bytes: String(body.byteLength),
            digest: `sha256:${digest}`,
          }
          return readAs(
            await lease.engine.convert({
              access: { tenant, principal },
              media: {
                reference,
                mediaType: PDF,
                bytes: body.byteLength,
                async *open() {
                  yield body
                },
              },
              parameters: {},
              signal,
            }),
          )
        } finally {
          lease.release()
        }
      },
    },
  }
}
