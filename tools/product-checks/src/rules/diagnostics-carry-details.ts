import { isTestPath, type Rule, type Violation } from '@omne-harness/repo-toolchain/core/rule'
import { DIAGNOSTICS_KIND_ONLY } from './diagnostics-carry-details.baseline.ts'

// A diagnostic built from a failure's kind alone: the field, reason or dependency it carried is gone (#2511, #5b).
const KIND_ONLY =
  /(?:diagnostic\s*:\s*|unavailable\(\s*)`[^`]*\$\{\s*[\w$.?]*[Ff]ailure\??\.kind\s*\}/g

type Known = Readonly<Record<string, number>>

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length
}

export function createDiagnosticsCarryDetails(known: Known): Rule {
  return {
    id: 'diagnostics-carry-details',
    source: '#2511 与生成参考图的 transport-invalid：诊断只留失败的类别，排查时看不到字段与原因',
    description:
      '诊断（diagnostic 字段、unavailable(…)）不只拼失败的 kind：用 operation-result 的 failureWords 带上它的明细。已有的写法记在基线里，只许减少',
    check(files) {
      const out: Violation[] = []
      const seen = new Set<string>()
      for (const file of files) {
        if (isTestPath(file.path) || !file.path.endsWith('.ts')) continue
        const lines = file.text.split('\n')
        const hits = [...file.text.matchAll(KIND_ONLY)].filter(
          hit => !/^\s*(?:\/\/|\*)/.test(lines[lineOf(file.text, hit.index) - 1] ?? ''),
        )
        const allowed = known[file.path] ?? 0
        seen.add(file.path)
        if (hits.length > allowed)
          for (const hit of hits.slice(allowed))
            out.push({
              rule: this.id,
              path: file.path,
              line: lineOf(file.text, hit.index),
              message: '诊断只拼了失败的 kind，丢了它带的字段与原因：改用 failureWords(failure)',
            })
        else if (hits.length < allowed)
          out.push({
            rule: this.id,
            path: file.path,
            line: 1,
            message: `基线过宽：这里只剩 ${String(hits.length)} 处，把 diagnostics-carry-details.baseline.ts 收紧到它`,
          })
      }
      return out
    },
  }
}

export const diagnosticsCarryDetails: Rule = createDiagnosticsCarryDetails(DIAGNOSTICS_KIND_ONLY)
