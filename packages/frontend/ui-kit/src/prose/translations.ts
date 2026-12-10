export interface ProseTranslations {
  readonly copyCode: string
  readonly copied: string
  readonly copyFailed: string
  readonly downloadFile: string
  readonly showAll: string
  readonly wrapLines: string
  readonly unwrapLines: string
  readonly showLess: string
  readonly codeWriting: string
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
  readonly fullscreen: string
  readonly exitFullscreen: string
  readonly tableTitle: string
  readonly zoomIn: string
  readonly zoomOut: string
  readonly fitDiagram: string
  readonly downloadDiagramAsSvg: string
  readonly downloadDiagramAsPng: string
  readonly downloadDiagramAsMermaid: string
  readonly downloadImage: string
  readonly imageLoading: string
  readonly imageLoadFailed: string
  readonly imageGenerating: string
  readonly originalUnreadable: (reason: string) => string
  readonly openImage: (alt: string) => string
  readonly imagePreview: string
  readonly imageActions: string
  readonly closeImage: string
  readonly previousImage: string
  readonly nextImage: string
  readonly rotateLeft: string
  readonly rotateRight: string
  readonly flipHorizontally: string
  readonly flipVertically: string
}

export const PROSE_TRANSLATIONS: ProseTranslations = {
  copyCode: '复制代码',
  copied: '已复制',
  copyFailed: '没有复制成',
  downloadFile: '下载文件',
  showAll: '看全部',
  wrapLines: '自动换行',
  unwrapLines: '不换行',
  showLess: '收起',
  codeWriting: '还在生成',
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
  fullscreen: '全屏',
  exitFullscreen: '退出全屏',
  tableTitle: '表格',
  zoomIn: '放大',
  zoomOut: '缩小',
  fitDiagram: '适应大小',
  downloadDiagramAsSvg: '下载为 SVG',
  downloadDiagramAsPng: '下载为 PNG',
  downloadDiagramAsMermaid: '下载为 MMD',
  downloadImage: '下载图片',
  imageLoading: '图片在载入',
  imageLoadFailed: '图片无法加载',
  imageGenerating: '图片在生成',
  originalUnreadable: reason => `原图读不出来：${reason}`,
  openImage: alt => (alt === '' ? '看大图' : `看大图：${alt}`),
  imagePreview: '图片预览',
  imageActions: '缩放图片',
  closeImage: '关闭预览',
  previousImage: '上一张',
  nextImage: '下一张',
  rotateLeft: '向左转',
  rotateRight: '向右转',
  flipHorizontally: '左右翻转',
  flipVertically: '上下翻转',
}
