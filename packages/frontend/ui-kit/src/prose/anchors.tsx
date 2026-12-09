import { useAIMarkdownDocument } from '@ai-markdown/react'
import { createElement, type ComponentProps } from 'react'

import type { HastElement } from './code-block.tsx'

type HastNode = Readonly<{ type: string; value?: unknown; children?: readonly HastNode[] }>

const UNSLUGGED = /[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu

export function slugOf(text: string): string {
  return text.trim().toLowerCase().replace(UNSLUGGED, '').replaceAll(' ', '-')
}

function textOf(node: HastNode | undefined): string {
  if (node === undefined) return ''
  if (node.type === 'text' && typeof node.value === 'string') return node.value
  return (node.children ?? []).map(textOf).join('')
}

export function sectionId(prefix: string, anchor: string): string {
  let words = anchor
  try {
    words = decodeURIComponent(anchor)
  } catch {
    words = anchor
  }
  return `${prefix}${slugOf(words)}`
}

export function jumpTo(id: string): boolean {
  const target = document.getElementById(id)
  if (target === null) return false
  target.scrollIntoView({ block: 'start' })
  return true
}

type HeadingProps = ComponentProps<'h1'> & { readonly node?: HastElement | undefined }

function heading(level: 1 | 2 | 3 | 4 | 5 | 6) {
  return function ProseHeading({ node, children, ...props }: HeadingProps) {
    const { clobberPrefix } = useAIMarkdownDocument()
    const id = sectionId(clobberPrefix, textOf(node as HastNode | undefined))
    return createElement(`h${level}`, { ...props, id }, children)
  }
}

export const HEADINGS = {
  h1: heading(1),
  h2: heading(2),
  h3: heading(3),
  h4: heading(4),
  h5: heading(5),
  h6: heading(6),
}
