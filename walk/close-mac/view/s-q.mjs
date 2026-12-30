export default async ctx => { const { d } = ctx; const t = i => ({ owner: { kind: 'asset', category: 'tool', name: 'OmneExtensions' }, item: i }); const out = {}
  out.now = JSON.stringify((await d.call('assets/v1', 'describe-setting', t('run-code'))).json).slice(0, 900)
  const l = (await d.call('session/v2', 'list-sessions', { cursor: null, limit: 3 }, { revision: 1 })).json.body.sessions; out.sessions = JSON.stringify(l).slice(0, 1500); return out }
