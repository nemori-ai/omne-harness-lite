import { isTestPath, scanLines, type Rule } from '@omne-harness/repo-toolchain/core/rule'

const PRODUCT = /^(?:packages|apps)\//u
const MODEL = /^packages\/model\//u

export const outputLimitOwner: Rule = {
  id: 'output-limit-owner',
  source: 'packages/model/SPEC.md#计量',
  description:
    '档案的输出上限只由 Model 读：输出用输入留下的窗口，Model 以外的生产源码不读 output.provided，不从输入里扣它',
  check(files) {
    return scanLines(
      this,
      files,
      /\boutput\.provided\b/u,
      '读了档案的输出上限；它只由 Model 读，输入的预算只看窗口与压缩比例',
      path => !PRODUCT.test(path) || MODEL.test(path) || isTestPath(path),
    )
  },
}
