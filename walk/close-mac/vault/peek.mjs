export default async ctx => { await ctx.shot('peek-' + Date.now()); return (await ctx.page.locator('.omne-session-main').innerText()).slice(-1500) }
