import type { Rule } from '@omne-harness/repo-toolchain/core/rule'

/** A file some program makes for a moment, named after its process: `_tmp_<pid>_<hex>`. */
const TEMPORARY = /(?:^|\/)_tmp_\d+_[0-9a-f]+$/u

export const noTempFiles: Rule = {
  id: 'no-temp-files',
  source: 'tools/product-checks/SPEC.md 扫描与报告',
  description: '被跟踪的文件里不许有以进程号起名的临时文件',
  check(files) {
    return files
      .filter(({ path }) => TEMPORARY.test(path))
      .map(({ path }) => ({
        rule: this.id,
        path,
        line: 1,
        message: '这是一个程序留下的临时文件，从 Git 里去掉',
      }))
  },
}
