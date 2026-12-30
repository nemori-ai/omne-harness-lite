import json, os, shutil, subprocess, sys
P = sys.argv[1]
if os.path.exists(P): sys.exit(f'已经在了：{P}')
def put(root, files):
    for path, text in files.items():
        at = os.path.join(root, path); os.makedirs(os.path.dirname(at), exist_ok=True); open(at, 'w').write(text)
def git(root, *a): subprocess.run(['git', '-C', root, '-c', 'user.name=w', '-c', 'user.email=w@example.org', *a], check=True, capture_output=True)
many = lambda what: '\n\n'.join(f'{what}第 {i} 段。' for i in range(1, 31))
NOTES = {
 '首页.md': '# 小店手册\n\n先看[[定价规则]]，活动看[[促销日历]]。\n',
 '定价规则.md': '---\ntags: [定价]\naliases: [价格]\n---\n# 怎样定价\n\n先减优惠，再加税，#规则 只有这一条。\n\n退货时看[[退货流程#退款|退款怎么算]]，会员的看下面。\n\n![[会员等级]]\n\n清仓的写在[[清仓名单]]。\n',
 '会员等级.md': '满一千元升一级。\n',
 '促销日历.md': '# 促销日历\n\n叠加的次序照[[价格]]那一篇。\n',
 '售后/退货流程.md': '# 退货流程\n\n' + many('流程') + '\n\n## 退款\n\n按[[定价规则|当天的价格]]原路退。\n',
 '没人提到.md': '自己待着。\n'}
shop = os.path.join(P, 'shop')
put(shop, {**{f'docs/{k}': v for k, v in NOTES.items()}, 'docs/.obsidian/app.json': '{}', 'src/cart.ts': '// 规则在 docs/定价规则.md\nexport const total = 0\n', 'README.md': '# 小店\n\n怎样定价见 [定价规则](docs/定价规则.md)。\n',
 '.omne/workspace.json': '{\n  // 副本怎样准备\n  "copies": { "prepare": "npm install" },\n  "other": { "kept": [1, 2] }\n}\n'})
notes = os.path.join(P, 'notebook')
put(notes, {**NOTES, '.obsidian/app.json': '{}'})
drive = os.path.join(P, 'drive')
put(drive, {'.omne/workspace.json': '{ "conventions": { "资料": "file-drive" } }\n', '资料/合同/样本.txt': '甲方与乙方\n', '资料/报价.md': '# 报价\n\n一百元\n', '资料/说明.txt': '说明\n', 'src/cart.ts': 'export {}\n'})
for root in (shop, notes, drive): git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'start')
