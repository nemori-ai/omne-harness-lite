import { isFileLink } from '../../model/preview-document.ts'

export function mountReadingCopy(
  article: HTMLElement,
  copy: DocumentFragment,
  openWeb?: (url: string) => void,
): () => void {
  article.replaceChildren(copy.cloneNode(true))
  const controller = new AbortController()
  for (const link of article.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    link.addEventListener(
      'click',
      event => {
        const href = link.getAttribute('href')
        if (!href) return
        event.preventDefault()
        if (!href.startsWith('#')) {
          if (/^https?:\/\//i.test(href) || isFileLink(href)) openWeb?.(href)
          return
        }
        let id: string
        try {
          id = decodeURIComponent(href.slice(1))
        } catch {
          return
        }
        article
          .querySelector(`[data-report-anchor="${CSS.escape(id)}"]`)
          ?.scrollIntoView({ block: 'start' })
      },
      { signal: controller.signal },
    )
  }
  return () => controller.abort()
}
