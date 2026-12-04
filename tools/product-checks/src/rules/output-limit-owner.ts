import { isTestPath, scanLines, type Rule } from '@omne-harness/repo-toolchain/core/rule'

const PRODUCT = /^(?:packages|apps)\//u
const MODEL = /^packages\/model\//u

export const outputLimitOwner: Rule = {
  id: 'output-limit-owner',
  source: 'packages/model/SPEC.md#计量',
  description:
    '档案的输出上限只由 Model 读：Model 以外的生产源码不读 output.provided，改调 fittingOutputLimit 或 contextTokensOf',
  check(files) {
    return scanLines(
      this,
      files,
      /\boutput\.provided\b/u,
      '读了档案的输出上限；它只由 Model 读，改调 Model 的 fittingOutputLimit 或 contextTokensOf',
      path => !PRODUCT.test(path) || MODEL.test(path) || isTestPath(path),
    )
  },
}
