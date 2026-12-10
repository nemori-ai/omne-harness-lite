// A classic worker: the module address is relative to this file, which the application serves from the package.
;(async () => {
  try {
    const answer = await WebAssembly.instantiateStreaming(fetch('./kernel.wasm'))
    postMessage(answer.instance.exports.add(2, 40))
  } catch (error) {
    postMessage(`failed: ${String(error)}`)
  }
})()
