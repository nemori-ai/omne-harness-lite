import { APP_HOST, APP_SCHEME } from './app-url.ts'

function ownPage(url: string): boolean {
  if (!URL.canParse(url)) return false
  const parsed = new URL(url)
  return parsed.protocol === `${APP_SCHEME}:` && parsed.host === APP_HOST
}

/** What a page may have: the microphone, to record speech, with no video; and the app's own page writing plain or
 *  sanitized content to the clipboard, so its copy buttons copy. Reading the clipboard and everything else is refused. */
export function granted(permission: string, media: readonly string[], url: string): boolean {
  if (permission === 'clipboard-sanitized-write') return ownPage(url)
  return permission === 'media' && media.length > 0 && media.every(type => type === 'audio')
}
