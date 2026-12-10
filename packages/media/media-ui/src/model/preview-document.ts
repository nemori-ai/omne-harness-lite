import { fromHtml } from 'hast-util-from-html'
import { sanitize } from 'hast-util-sanitize'
import { toHtml } from 'hast-util-to-html'
import { marked } from 'marked'

/** The desktop prints this reading copy. Only the save dialog chooses a destination. */
export type PrintDocument = (
  document: Readonly<{ displayName: string; html: string }>,
) => Promise<
  Readonly<{ kind: 'saved' } | { kind: 'cancelled' } | { kind: 'failed'; reason: string }>
>

const TAGS = [
  'article',
  'section',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'div',
  'span',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'a',
  'strong',
  'b',
  'em',
  'i',
  's',
  'sup',
  'sub',
  'small',
  'br',
  'hr',
  'pre',
  'code',
  'kbd',
  'blockquote',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'caption',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'figure',
  'figcaption',
  'img',
  'details',
  'summary',
]
const EMBEDDED_IMAGE = /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z\d+/=\s]+$/i

/** A link to another file by its path: no scheme, not to a host. The host resolves it among the files it delivered. */
export const isFileLink = (href: string): boolean =>
  href !== '' && !/^(?:#|[\\/]{2}|[a-z][\w+.-]*:)/i.test(href)

/** Keep reading order, tables, embedded figures and citations in an inert fragment. */
export function readingCopy(bytes: Uint8Array, type: string): DocumentFragment {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (type !== 'text/html' && type !== 'text/markdown') {
    const pre = document.createElement('pre')
    pre.textContent = text
    const copy = document.createDocumentFragment()
    copy.append(pre)
    return copy
  }
  const source = type === 'text/markdown' ? marked.parse(text, { async: false }) : text
  return inertMarkup(source, false)
}

/** Vendor-generated Word formatting is retained only for the isolated document frame. */
export function wordPageMarkup(source: string): string {
  const holder = document.createElement('template')
  holder.content.append(inertMarkup(source, true))
  return holder.innerHTML
}

function inertMarkup(source: string, word: boolean): DocumentFragment {
  // Parse before creating any browser elements so embedded resources cannot make requests.
  const safe = sanitize(fromHtml(source, { fragment: true }), {
    tagNames: TAGS,
    attributes: {
      '*': word ? ['id', 'className', 'style'] : ['id'],
      a: ['href'],
      img: ['src', 'alt'],
      td: ['colSpan', 'rowSpan'],
      th: ['colSpan', 'rowSpan'],
      ol: ['start'],
    },
    protocols: { href: ['https', 'http'], src: ['data'] },
    clobber: [],
    strip: ['script', 'style', 'iframe', 'object', 'template', 'title'],
  })
  const template = document.createElement('template')
  template.innerHTML = toHtml(safe)
  const copy = template.content
  for (const img of copy.querySelectorAll('img'))
    if (!EMBEDDED_IMAGE.test(img.getAttribute('src') ?? '')) img.replaceWith(img.alt)
  for (const node of copy.querySelectorAll('[id]')) {
    node.setAttribute('data-report-anchor', node.id)
    node.removeAttribute('id')
  }
  for (const link of copy.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href') ?? ''
    if (href.startsWith('#') || isFileLink(href)) continue
    let url: URL
    try {
      url = new URL(href)
    } catch {
      link.removeAttribute('href')
      continue
    }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
      link.removeAttribute('href')
  }
  return copy
}
