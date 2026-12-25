export const side = p => p.locator('.omne-session-side')
export const rowOf = (p, name) => side(p).getByRole('treeitem', { name, exact: true })
export const tab = (p, name) => side(p).getByRole('button', { name, exact: true }).and(p.locator('[data-segment]'))
export const box = p => p.getByRole('textbox', { name: '输入消息' })
export const code = p => side(p).locator('.omne-preview-pane:not([hidden]) .cm-content')
/** Samples what the page shows every `every` ms into window.__seen, a new entry only when it changed. */
export const watchPage = (p, words) => p.evaluate(words => {
  clearInterval(globalThis.__timer); globalThis.__seen = []; let was = ''; const t0 = performance.now()
  if (!globalThis.__focus) { globalThis.__focus = []; addEventListener('focus', () => globalThis.__focus.push(Date.now())); document.addEventListener('visibilitychange', () => globalThis.__focus.push('v' + Date.now())) }
  const look = () => {
    const one = {
      bubbles: [...document.querySelectorAll('.omne-message[data-role=user]')].filter(m => m.textContent.includes(words)).map(m => m.dataset.pending ?? 'plain'),
      typed: document.querySelector('[aria-label=输入消息]')?.textContent?.slice(0, 40) || document.querySelector('textarea[aria-label=输入消息]')?.value || '',
      buttons: [...document.querySelectorAll('button')].map(b => b.getAttribute('aria-label') ?? b.textContent).filter(t => /停|发送/u.test(t)),
      tools: [...document.querySelectorAll('.omne-process')].map(e => { const h = e.querySelector('.omne-process-head'); return `${h.querySelector('[class*=trace]')?.dataset.state ?? h.firstElementChild?.dataset.state ?? h.innerHTML.match(/live|settled/u)?.[0] ?? '?'}|${h.innerText.replace(/\s+/gu, ' ')}` }),
      figure: [...document.querySelectorAll('.omne-figure-layer *, .omne-session-figure *')].flatMap(e => Object.entries(e.dataset).filter(([k]) => /doing|state|motion|mode/u.test(k)).map(([k, v]) => `${k}=${v}`)).slice(0, 6),
    }
    const text = JSON.stringify(one); if (text !== was) { was = text; globalThis.__seen.push({ at: Math.round(performance.now() - t0), ...one }) }
  }
  look(); globalThis.__timer = setInterval(look, 50); globalThis.__t0 = t0
}, words)
export const seen = p => p.evaluate(() => globalThis.__seen)
export const ended = async (ctx, n, minutes = 8) => { const until = Date.now() + minutes * 60_000
  while (Date.now() < until) { const h = ctx.d.omne(['read-history', '--session', ctx.state.session]).stdout; if ((h.match(/^#\d+ run\.terminal:/gmu) ?? []).length >= n) return h; await ctx.sleep(2000) } return 'TIMED OUT' }
export const sessionOf = async ctx => (await ctx.d.call('session/v1', 'list-sessions', { cursor: null, limit: 1 }, { revision: 23 })).json.body.sessions[0].session
