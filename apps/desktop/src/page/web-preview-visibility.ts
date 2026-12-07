function painted(element: Element): boolean {
  if (element.getClientRects().length === 0) return false
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (
      node.hasAttribute('hidden') ||
      node.getAttribute('aria-hidden') === 'true' ||
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      style.opacity === '0'
    )
      return false
  }
  return true
}

export function webViewportVisible(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect()
  if (
    document.visibilityState !== 'visible' ||
    !painted(element) ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    rect.bottom <= 0 ||
    rect.right <= 0 ||
    rect.left >= innerWidth ||
    rect.top >= innerHeight
  )
    return false
  return ![
    ...document.querySelectorAll(
      '[role=dialog],dialog[open],[data-keyboard-modal][data-state=open],.omne-ink-bubble,.omne-say-bubble',
    ),
  ].some(node => {
    if (node.contains(element) || !painted(node)) return false
    const cover = node.getBoundingClientRect()
    return (
      cover.width > 0 &&
      cover.height > 0 &&
      cover.left < Math.min(innerWidth, rect.right) &&
      cover.right > Math.max(0, rect.left) &&
      cover.top < Math.min(innerHeight, rect.bottom) &&
      cover.bottom > Math.max(0, rect.top)
    )
  })
}
