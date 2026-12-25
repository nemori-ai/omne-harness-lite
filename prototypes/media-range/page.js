window.run = async names => {
  const files = {}, reads = {}
  window.bridge.onAsk(async (s, a, b) => { if (files[s].gone) return null; reads[s] += b - a; return files[s].bytes.slice(a, b).buffer })
  const wait = (el, e, ms = 12000) => new Promise((ok, no) => { el.addEventListener(e, ok, { once: true }); el.addEventListener('error', () => no(new Error('media error ' + el.error?.code)), { once: true }); setTimeout(() => no(new Error('timeout ' + e)), ms) })
  const rows = []
  for (const n of names) {
    const [name, type] = n.split('|'); files[name] = { bytes: new Uint8Array(await window.bridge.file(name)) }; reads[name] = 0
    const total = files[name].bytes.length, mb = () => +(reads[name] / 1e6).toFixed(2), row = { name, totalMB: +(total / 1e6).toFixed(1) }
    try {
      const el = document.createElement(type.startsWith('video') ? 'video' : 'audio'); el.muted = true; el.preload = 'metadata'
      el.src = '/source/' + [name, total, type].map(encodeURIComponent).join('/'); document.body.append(el)
      await wait(el, 'loadedmetadata'); row.duration = +el.duration.toFixed(1); row.seekableTo = +el.seekable.end(0).toFixed(1); row.metaMB = mb()
      let t = performance.now(); el.currentTime = el.duration * 0.9; await wait(el, 'seeked'); row.seekMs = Math.round(performance.now() - t); row.at = +el.currentTime.toFixed(1); row.afterSeekMB = mb()
      await el.play(); await new Promise(r => setTimeout(r, 1500)); row.playedTo = +el.currentTime.toFixed(1); row.afterPlayMB = mb()
      files[name].gone = true; el.currentTime = el.duration * 0.3; row.goneSays = await wait(el, 'seeked', 4000).then(() => 'seeked', e => e.message)
      el.remove()
    } catch (e) { row.failed = String(e.message); row.readMB = mb() }
    rows.push(row)
  }
  return rows
}
