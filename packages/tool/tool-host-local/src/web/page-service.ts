import type { FetchedPage, WebFailure } from '@omne-harness/tool-definitions'
import type { Outcome } from '@omne-harness/operation-result'
import { Agent, fetch as undiciFetch } from 'undici'
import { z } from 'zod'
import { parseContentType, readCapped } from './body.ts'

/** A service that opens a page in its own place and gives its text, asked for a page the site did not give to a plain GET. */
export type PageService = Readonly<{
  target: string
  credential?: Readonly<{ header: string; value: string }>
  timeoutMs: number
  maxBodyBytes: number
  allowInsecureHttp?: boolean | undefined
  certificateAuthority?: string | undefined
}>

const SHELL_CHARS = 200
const CHALLENGE_CHARS = 3000
const CHALLENGE =
  /just a moment|enable javascript|checking your browser|verify (?:that )?you are (?:a )?human|are you a robot|captcha|access denied/iu
/** The answers of a site that turns a plain reader away. One that asks for a login, or has no such page, gives a service nothing else. */
const TURNED_AWAY = new Set([403, 405, 406, 418, 429, 451, 503])
const PRIVATE_NAME = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|test|invalid)$/iu

const answerSchema = z.looseObject({
  code: z.literal(200),
  data: z.looseObject({
    url: z.url({ protocol: /^https?$/u }).nullish(),
    content: z.string(),
    warning: z.string().nullish(),
  }),
})

const isBlank = (text: string): boolean => {
  const { length } = text.trim()
  return length < SHELL_CHARS || (length < CHALLENGE_CHARS && CHALLENGE.test(text))
}

/** Whether the site turned the reader away, or gave a page with next to nothing on it. */
export function pageWithheld(answer: Outcome<FetchedPage, WebFailure>): boolean {
  if ('ok' in answer) return answer.ok.mediaType === 'text/html' && isBlank(answer.ok.markdown)
  const { failure } = answer
  return failure.kind === 'upstream' && TURNED_AWAY.has(failure.status)
}

/** Whether the address is one of the public web: only such an address is told to anyone else. */
export function isPublicPage(address: string): boolean {
  const { hostname } = new URL(address)
  return hostname.includes('.') && !/^[\d.]+$/u.test(hostname) && !PRIVATE_NAME.test(hostname)
}

/** The page as the service reads it, or nothing when it has no more of it than the site gave. */
export async function readThrough(
  service: PageService,
  url: string,
  signal: AbortSignal,
): Promise<FetchedPage | undefined> {
  const target = new URL(service.target)
  if (target.protocol !== 'https:' && service.allowInsecureHttp !== true) return undefined
  const { certificateAuthority: ca } = service
  const agent = new Agent(ca === undefined ? {} : { connect: { ca } })
  try {
    const response = await undiciFetch(target, {
      method: 'POST',
      redirect: 'manual',
      dispatcher: agent,
      signal: AbortSignal.any([signal, AbortSignal.timeout(service.timeoutMs)]),
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'x-retain-images': 'none',
        ...(service.credential === undefined
          ? {}
          : { [service.credential.header]: service.credential.value }),
      },
      body: JSON.stringify({ url }),
    })
    const { mediaType } = parseContentType(response.headers.get('content-type'))
    if (!response.ok || mediaType !== 'application/json') {
      await response.body?.cancel()
      return undefined
    }
    const body = await readCapped(response.body, service.maxBodyBytes)
    if (body.truncated) return undefined
    const read = answerSchema.safeParse(JSON.parse(new TextDecoder().decode(body.bytes)))
    if (!read.success) return undefined
    const { content, warning, url: landed } = read.data.data
    if (isBlank(content) || /returned error/iu.test(warning ?? '')) return undefined
    return {
      finalUrl: landed ?? url,
      mediaType: 'text/markdown',
      markdown: content,
      truncated: false,
      readBy: target.host,
    }
  } catch {
    return undefined
  } finally {
    await agent.destroy()
  }
}
