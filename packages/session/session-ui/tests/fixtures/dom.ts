import { saySelectionAsBrowsersDo } from '@omne-harness/shell-contract/testing'
Object.assign(Element.prototype, {
  animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
})
saySelectionAsBrowsersDo(document)
