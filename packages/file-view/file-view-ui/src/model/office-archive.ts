import { unzipSync, zipSync } from 'fflate'

const MAX_PARTS = 10_000
const MAX_PART_BYTES = 16 * 1024 * 1024
const MAX_TOTAL_BYTES = 64 * 1024 * 1024
const MAX_RATIO = 200
const text = new TextDecoder('utf-8', { fatal: true })
const bad = (reason: string): never => {
  throw new Error(reason)
}

const PLAIN_MAIN: readonly (readonly [macros: RegExp, plain: string])[] = [
  [/vnd\.ms-word\.document\.macroEnabled\.main/gi, 'wordprocessingml.document.main'],
  [/vnd\.ms-excel\.sheet\.macroEnabled\.main/gi, 'spreadsheetml.sheet.main'],
  [/vnd\.ms-powerpoint\.presentation\.macroEnabled\.main/gi, 'presentationml.presentation.main'],
]
const NAMED_MACROS = /<(?:[\w-]+:)?(?:Default|Override|Relationship)\b[^>]*vbaProject[^>]*\/>/gi
const isMacros = (name: string) => /(?:^|\/)vba(?:project|data)[^/]*$/i.test(name)

/** What the package says of itself without its macros, which were not unpacked: the drawing then has nothing to miss. */
function withoutMacros(files: Record<string, Uint8Array>): void {
  for (const name of Object.keys(files)) {
    if (name !== '[Content_Types].xml' && !name.endsWith('.rels')) continue
    const plain = PLAIN_MAIN.reduce(
      (said, [macros, main]) => said.replace(macros, `vnd.openxmlformats-officedocument.${main}`),
      text.decode(files[name]).replace(NAMED_MACROS, ''),
    )
    files[name] = new TextEncoder().encode(plain)
  }
}

/** Apply read budgets in fflate's directory filter before each part is inflated. */
export function officeArchive(bytes: Uint8Array, mainPart: string, hasMacros = false): Uint8Array {
  const names = new Set<string>()
  let expanded = 0
  const files = unzipSync(bytes, {
    filter(part) {
      const { name, size, originalSize, compression } = part
      if (
        !name ||
        name.startsWith('/') ||
        name.includes('\\') ||
        name.includes('\0') ||
        name
          .split('/')
          .some(segment =>
            ['.', '..', '__proto__', 'constructor', 'prototype'].includes(segment),
          ) ||
        names.has(name)
      )
        return bad('Office 包含重复或不安全的条目路径。')
      names.add(name)
      if (names.size > MAX_PARTS) return bad('Office 包的条目数超过安全读取预算。')
      expanded += originalSize
      if (
        originalSize > MAX_PART_BYTES ||
        expanded > MAX_TOTAL_BYTES ||
        originalSize > Math.max(65536, size * MAX_RATIO)
      )
        return bad('Office 包展开量超过安全读取预算。')
      if (compression !== 0 && compression !== 8) return bad('Office 包使用不支持的压缩方法。')
      if (hasMacros && isMacros(name)) return false
      if (/(?:^|\/)(?:vbaproject|activex|embeddings)(?:[/.]|$)/i.test(name) || /\.svg$/i.test(name))
        return bad('此预览不运行宏、嵌入对象或 SVG；请用「取回」保存原件。')
      return true
    },
  })
  if (!names.has('[Content_Types].xml') || !names.has(mainPart))
    return bad('Office 包缺少有效的内容清单。')
  if (hasMacros) withoutMacros(files)
  let actual = 0
  for (const [name, body] of Object.entries(files)) {
    actual += body.length
    if (body.length > MAX_PART_BYTES || actual > MAX_TOTAL_BYTES)
      return bad('Office 包展开量超出安全预算。')
    if (!/\.(?:xml|rels)$/i.test(name)) continue
    const xml = text.decode(body)
    if (
      /<!DOCTYPE|<!ENTITY/i.test(xml) ||
      /<(?:[^>]*:)?Override\b[^>]*ContentType=["'][^"']*(?:macroEnabled|vbaProject)/i.test(xml)
    )
      return bad('Office 包包含不支持的活动内容。')
    if (!name.endsWith('.rels')) continue
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    if (doc.querySelector('parsererror')) return bad('Office 关系清单损坏。')
    for (const relation of Array.from(doc.getElementsByTagName('*')).filter(
      element => element.localName === 'Relationship',
    )) {
      if (relation.getAttribute('TargetMode')?.toLowerCase() !== 'external') continue
      const target = relation.getAttribute('Target') ?? ''
      if (!relation.getAttribute('Type')?.endsWith('/hyperlink') || !/^https?:\/\//i.test(target))
        return bad('此 Office 文件引用了外部资源，不能离线预览。')
      const url = new URL(target)
      if (url.username || url.password) return bad('Office 链接含有凭据。')
    }
  }
  // Repack validated parts so downstream ZIP readers see one unambiguous directory.
  return zipSync(files, { level: 0 })
}
