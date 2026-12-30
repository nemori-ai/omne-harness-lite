export default async ctx => { await ctx.shot("zz-stuck"); return (await ctx.page.locator(".omne-session-main").innerText()).slice(-900) }
