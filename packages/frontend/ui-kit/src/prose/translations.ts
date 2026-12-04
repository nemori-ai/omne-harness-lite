export interface ProseTranslations {
  readonly copyCode: string
  readonly copied: string
  readonly copyFailed: string
  readonly downloadFile: string
  readonly copyTable: string
  readonly copyTableAsCsv: string
  readonly copyTableAsTsv: string
  readonly copyTableAsMarkdown: string
  readonly downloadTable: string
  readonly downloadTableAsCsv: string
  readonly downloadTableAsMarkdown: string
  readonly downloadDiagram: string
  readonly diagramWaiting: string
  readonly diagramLoadFailed: string
  readonly diagramRetry: string
  readonly errorMermaid: string
  readonly diagramTooLarge: (length: number, limit: number) => string
  readonly mermaidAriaLabel: string
}

export const PROSE_TRANSLATIONS: ProseTranslations = {
  copyCode: '复制代码',
  copied: '已复制',
  copyFailed: '没有复制成',
  downloadFile: '下载文件',
  copyTable: '复制表格',
  copyTableAsCsv: '复制为 CSV',
  copyTableAsTsv: '复制为 TSV',
  copyTableAsMarkdown: '复制为 Markdown',
  downloadTable: '下载表格',
  downloadTableAsCsv: '下载为 CSV',
  downloadTableAsMarkdown: '下载为 Markdown',
  downloadDiagram: '下载图表',
  diagramWaiting: '图在写',
  diagramLoadFailed: '画图的部件没有载入',
  diagramRetry: '再试一次',
  errorMermaid: '图表无法渲染',
  diagramTooLarge: (length, limit) => `图太大了：${length} 字，上限 ${limit} 字`,
  mermaidAriaLabel: '图表',
}
