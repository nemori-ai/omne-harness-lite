export default async ctx => { const s = ctx.state.session; const out = {}
  const call = async (op, body) => { const t = Date.now(); const r = await ctx.d.call('drbs/v2', op, body, { revision: 6 }); return { ms: Date.now() - t, ...(r.json ?? r) } }
  const at = (await call('attached', { session: s })).body.attached; const docs = at.places.find(p => p.name === 'docs-site')
  out.detach = await call('detach', { session: s, controlId: `probe-${Date.now()}`, seen: at.seen, what: docs.ref }); out.again = await call('detach', { session: s, controlId: `probe-${Date.now()}`, seen: at.seen, what: docs.ref }); return JSON.stringify(out, null, 1).slice(0, 2500) }
