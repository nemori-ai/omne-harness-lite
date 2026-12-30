export default async ctx => { const { history } = await import('./m.mjs'); history(ctx); return 1 }
