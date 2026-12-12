"""中文语言包：产品与运营世界里人看得见、打得出的全部文字。

每种语言一个包（l10n/<语言>.py），结构与这份相同：同样的名字、同样的键、表的长度相同（造题的随机数按下标取，表长一变，
同一个种子造出的世界就变了）。gen.py 按内部键（英文标题、英文活动名……）挑选，再从包里取这种语言的文字；机器标识
（工单号、枚举值、编号、人的登录名）一律 ASCII，不进包。文字照那种语言的人自己会怎样写来写，不逐字翻译。
"""

import datetime as _dt

LANG = "zh"
SEP = ""  # 两句话之间

# ----------------------------------------------------------------------------------------------- people

FIRST = [  # (名, 登录名里用的 ASCII, 性别 m/f)；50 个，名彼此不同
    ("欣怡", "xinyi", "f"), ("浩然", "haoran", "m"), ("雨桐", "yutong", "f"), ("宇航", "yuhang", "m"), ("思琪", "siqi", "f"),
    ("俊杰", "junjie", "m"), ("婉清", "wanqing", "f"), ("志强", "zhiqiang", "m"), ("佳慧", "jiahui", "f"), ("明轩", "mingxuan", "m"),
    ("梦瑶", "mengyao", "f"), ("诗涵", "shihan", "f"), ("博文", "bowen", "m"), ("静怡", "jingyi", "f"), ("天宇", "tianyu", "m"),
    ("晓雯", "xiaowen", "f"), ("建国", "jianguo", "m"), ("若溪", "ruoxi", "f"), ("嘉豪", "jiahao", "m"), ("可馨", "kexin", "f"),
    ("雅婷", "yating", "f"), ("振宇", "zhenyu", "m"), ("丽娜", "lina", "f"), ("慧敏", "huimin", "f"), ("文博", "wenbo", "m"),
    ("晨曦", "chenxi", "f"), ("思远", "siyuan", "m"), ("紫萱", "zixuan", "f"), ("立伟", "liwei", "m"), ("一诺", "yinuo", "f"),
    ("承泽", "chengze", "m"), ("嘉怡", "jiayi", "f"), ("舒雅", "shuya", "f"), ("晓东", "xiaodong", "m"), ("芷若", "zhiruo", "f"),
    ("鹏飞", "pengfei", "m"), ("家乐", "jiale", "m"), ("秋月", "qiuyue", "f"), ("宏亮", "hongliang", "m"), ("美玲", "meiling", "f"),
    ("一鸣", "yiming", "m"), ("雪晴", "xueqing", "f"), ("卓然", "zhuoran", "m"), ("永康", "yongkang", "m"), ("宛如", "wanru", "f"),
    ("皓轩", "haoxuan", "m"), ("安琪", "anqi", "f"), ("国栋", "guodong", "m"), ("少华", "shaohua", "m"), ("海涛", "haitao", "m"),
]
LAST = [  # (姓, ASCII)；30 个
    ("王", "wang"), ("李", "li"), ("张", "zhang"), ("刘", "liu"), ("陈", "chen"),
    ("杨", "yang"), ("黄", "huang"), ("赵", "zhao"), ("周", "zhou"), ("吴", "wu"),
    ("徐", "xu"), ("孙", "sun"), ("马", "ma"), ("朱", "zhu"), ("胡", "hu"),
    ("郭", "guo"), ("何", "he"), ("林", "lin"), ("高", "gao"), ("罗", "luo"),
    ("郑", "zheng"), ("梁", "liang"), ("谢", "xie"), ("宋", "song"), ("唐", "tang"),
    ("韩", "han"), ("冯", "feng"), ("邓", "deng"), ("曹", "cao"), ("彭", "peng"),
]


def person(first, last):
    """name：名册上的全名；id：登录名（ASCII，名彼此不同所以不重）；call：同事在消息里怎样称呼他；sign：他发消息时的落款。"""
    full = f"{last[0]}{first[0]}"
    return {"name": full, "id": f"{first[1]}.{last[1]}", "call": full, "sign": full, "gender": first[2]}


# ----------------------------------------------------------------------------------------------- calendar

HOLIDAYS = [("2027-01-01", "元旦"), ("2027-02-05", "春节"), ("2027-02-08", "春节"), ("2027-02-09", "春节"),
            ("2027-02-10", "春节"), ("2027-02-11", "春节")]
WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
MONTHS = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"]


def holidays_text():
    groups = []
    for iso, name in HOLIDAYS:
        if groups and groups[-1][0] == name:
            groups[-1][1].append(iso)
        else:
            groups.append((name, [iso]))
    parts = []
    for name, isos in groups:
        days, year = [], None
        for iso in isos:
            d = _dt.date.fromisoformat(iso)
            days.append((f"{d.year}年" if d.year != year else "") + short(d))
            year = d.year
        parts.append(f"{name}（{'、'.join(days)}）")
    return "；".join(parts)


def nice(d):  # 星期与日期：Monday 23 November
    return f"{short(d)}（{WEEKDAYS[d.weekday()]}）"


def today_line(d):  # 用户先说今天是哪天：今天是11月16日（周一）。
    return f"今天是{nice(d)}。"


def short(d):  # 23 November
    return f"{d.month}月{d.day}日"


def full_date(d):  # 带年份：Monday 23 November 2026
    return f"{d.year}年{nice(d)}"


def month(d):  # 一个月的名字：October
    return MONTHS[d.month - 1]


def week(d):  # 从周一 d 开始的那一周
    return f"{short(d)}当周"


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else "、".join(items[:-1]) + "和" + items[-1]


# ----------------------------------------------------------------------------------------------- company vocabulary

TEAMS = {"MOB": "移动端组", "WEB": "网页端组", "PLT": "平台组", "GRW": "增长组", "BIL": "计费组"}
CHANNELS = {"email": "邮件", "push": "推送", "in-app": "应用内消息"}
QUEUES = {"MOB": "移动端组待办池", "WEB": "网页端组待办池", "PLT": "平台组待办池",
          "GRW": "增长组待办池", "BIL": "计费组待办池", "product": "产品经理（功能需求）",
          "billing-support": "计费客服", "support": "综合客服"}
DASHBOARDS = {"DB-GROWTH": "增长周报", "DB-HEALTH": "产品健康度", "DB-LEAD": "管理层月报"}
TILES = {"dau": "日活", "wau": "周活", "mau": "月活", "new_signups": "新增注册", "d1_retention": "次日留存",
         "d7_retention": "7日留存", "trial_conversion": "试用转化", "stickiness": "粘性（DAU/MAU）"}
METRICS = {"dau": "日活跃用户数", "wau": "周活跃用户数", "mau": "月活跃用户数",
           "new_signups": "新增注册用户数", "d1_retention": "次日留存率", "d7_retention": "7日留存率",
           "trial_conversion": "试用转付费率", "stickiness": "用户粘性（DAU/MAU）"}
METRIC_REVIEW_NOTE = "已在10月的指标评审会上复核。"
SEGMENT_EDITOR = "（在分群编辑器中创建）"

# ----------------------------------------------------------------------------------------------- tickets

BANK = {  # 内部键（英文标题）: (标题, 发版说明里的一句；任务与杂务没有)
    'Tables in notes': ('笔记支持插入表格', '用新的表格按钮，就能在任意笔记里插入表格。'),
    'Highlighter colours': ('多色高亮', '文字高亮现在有五种颜色可选。'),
    'Slash command menu': ('斜杠命令菜单', '输入 / 即可插入标题、列表、表格等内容。'),
    'Faster loading of long notes': ('长笔记加载提速', '长笔记的打开速度最快可达原来的两倍。'),
    'Smarter paste from web pages': ('网页内容粘贴更智能', '从网页粘贴内容时会保留原有的标题和列表。'),
    'Word count in the status bar': ('状态栏显示字数', '状态栏现在会显示当前笔记的字数。'),
    'Undo removes more than the last change': ('撤销会撤回不止最后一次修改', '撤销现在只会撤回你的最后一次修改。'),
    'Pasting from Word loses bullet indentation': ('从 Word 粘贴后项目符号缩进丢失', '从 Word 粘贴的项目符号列表会保留原有缩进。'),
    'Cursor jumps to start after inserting an image': ('插入图片后光标跳到开头', '插入图片后，光标会停留在原来的位置。'),
    'Upgrade the editor framework to v4': ('编辑器框架升级到 v4', ''),
    'Remove legacy formatting toolbar code': ('移除旧版格式工具栏代码', ''),
    'Keyboard shortcut cheat sheet': ('快捷键速查表', 'Web 版新增快捷键速查表，列出全部键盘快捷键。'),
    'Drag notes between notebooks': ('在笔记本之间拖动笔记', '在侧边栏里就能把笔记从一个笔记本拖到另一个笔记本。'),
    'Remember sidebar width': ('记住侧边栏宽度', 'Web 版会记住你调整过的侧边栏宽度。'),
    'Faster first load on slow connections': ('慢速网络下首次加载提速', 'Web 版在网络较慢时启动更快了。'),
    'Blank page in Firefox': ('Firefox 中显示空白页', 'Web 版在 Firefox 中又能正常加载了。'),
    'Dark mode text unreadable in tables': ('深色模式下表格文字看不清', '深色模式下，表格里的文字现在清晰易读。'),
    'Print view cuts off the last page': ('打印时最后一页被截断', '打印笔记时不会再截掉最后一页。'),
    'Move the web build to the new CI runners': ('Web 构建迁移到新的 CI 执行机', ''),
    'Add error tracking to the settings page': ('设置页接入错误监控', ''),
    'Lock screen widget': ('锁屏小组件', '新增锁屏小组件，可显示你置顶的笔记。'),
    'Apple Watch checklist app': ('Apple Watch 清单应用', '在 Apple Watch 上就能查看并勾选你的清单。'),
    'Haptic feedback on checklist items': ('勾选清单项时的触感反馈', '勾选清单项时会有轻微的触感反馈。'),
    'Faster launch on older iPhones': ('旧款 iPhone 启动提速', '应用在旧款 iPhone 上启动更快了。'),
    'Keyboard covers the last line while typing': ('输入时键盘遮挡最后一行', '在 iPhone 和 iPad 上输入时，键盘不再遮挡正在输入的那一行。'),
    'Home screen widget shows deleted notes': ('主屏幕小组件显示已删除的笔记', '主屏幕小组件不再显示已删除的笔记。'),
    'Share sheet freezes with large images': ('通过共享表单存入大图时卡死', '通过共享表单把大图存入笔记时，应用不再卡死。'),
    'Drop iOS 16 support code': ('移除 iOS 16 兼容代码', ''),
    'Update App Store screenshots': ('更新 App Store 截图', ''),
    'Home screen widget for Android': ('Android 桌面小组件', 'Android 版新增桌面小组件，可显示你置顶的笔记。'),
    'Quick note tile in quick settings': ('快捷设置中的快速笔记图块', '在快捷设置面板里就能直接新建笔记。'),
    'Material You colours': ('Material You 动态配色', '应用现在会跟随手机的 Material You 配色。'),
    'Smaller app download': ('缩小应用安装包', 'Android 版安装包缩小了约三分之一。'),
    'Crash when opening a note with a PDF attachment': ('打开带 PDF 附件的笔记时闪退', '打开带 PDF 附件的笔记时，应用不再闪退。'),
    'Dark mode resets to light after restart': ('重启后深色模式变回浅色', '重启应用后，深色模式设置会保持不变。'),
    'Back button closes the note without saving': ('按返回键未保存就关闭笔记', '按返回键时，会先保存笔记再关闭。'),
    'Migrate to the new Android build plugin': ('迁移到新版 Android 构建插件', ''),
    'Raise the target SDK to 35': ('目标 SDK 提升到 35', ''),
    'Choose which notebooks sync to your phone': ('选择同步到手机的笔记本', '可以自己选择哪些笔记本保存在手机上。'),
    'Faster sync for large notebooks': ('大型笔记本同步提速', '大型笔记本的同步速度最快可达原来的三倍。'),
    'Sync status indicator': ('同步状态指示', '笔记正在同步时，会显示一个小图标。'),
    'Offline edits lost after reconnecting': ('重新联网后离线修改丢失', '离线时做的修改在重新联网后会被保留。'),
    'Notes duplicated after syncing two devices': ('两台设备同步后笔记重复', '两台设备同步时不再出现重复的笔记。'),
    'Sync stalls on notes with large attachments': ('带大附件的笔记同步卡住', '带大附件的笔记也能顺利同步，不再卡住。'),
    'Sync protocol v3 migration': ('同步协议迁移到 v3', ''),
    'Sharded storage for attachments': ('附件分片存储', ''),
    'Clean up old sync tombstones': ('清理旧的同步墓碑记录', ''),
    'Search inside attached PDFs': ('搜索 PDF 附件内容', '搜索现在也会查找 PDF 附件里的内容。'),
    'Saved searches': ('保存搜索', '可以保存搜索，之后在侧边栏一点就能再次搜索。'),
    'Search results show matching text': ('搜索结果显示匹配文字', '搜索结果会显示匹配到的文字。'),
    'Typo-tolerant search': ('搜索支持错别字容错', '即使有字输错了，搜索也能找到相关笔记。'),
    'Search misses words with accents': ('简体搜索匹配不到繁体内容', '用简体字搜索时，也能找到用繁体字写的内容了。'),
    'Search ignores notes in shared notebooks': ('搜索不包含共享笔记本中的笔记', '搜索结果现在会包含共享笔记本里的笔记。'),
    'Reindex search after the tokenizer change': ('分词器变更后重建搜索索引', ''),
    'Remove old search API endpoints': ('下线旧的搜索 API 接口', ''),
    'Export a notebook to Word': ('笔记本导出为 Word', '可以把整个笔记本导出为一份 Word 文档。'),
    'Scheduled backups to cloud storage': ('定时备份到云存储', '可以每周自动把笔记备份到云存储。'),
    'Export keeps note links': ('导出时保留笔记间链接', '在导出的文件里，笔记之间的链接依然有效。'),
    'Faster PDF export': ('PDF 导出提速', '长笔记导出 PDF 的速度提升了一倍。'),
    'PDF export cuts off wide images': ('PDF 导出时宽图被截断', '导出 PDF 时，宽图会完整显示在页面内。'),
    'Markdown export drops checkbox state': ('Markdown 导出丢失复选框勾选状态', '导出 Markdown 时，已勾选的复选框会保持勾选。'),
    'Retire the legacy export service': ('下线旧版导出服务', ''),
    'Lower latency in South America': ('降低南美地区访问延迟', '南美地区的笔记加载速度更快了。'),
    'Faster attachment downloads in Asia': ('亚洲地区附件下载提速', '亚洲地区的附件下载速度更快了。'),
    'Image uploads time out in India': ('印度地区图片上传超时', '在印度上传图片不会再超时。'),
    'Move attachments to the new storage cluster': ('附件迁移到新存储集群', ''),
    'Rate limiting for the public API': ('公开 API 限流', ''),
    'Add a second region for disaster recovery': ('新增第二个容灾区域', ''),
    'Rotate TLS certificates automatically': ('TLS 证书自动轮换', ''),
    'Share with edit rights without an account': ('无需账号即可编辑分享的笔记', '没有账号的人现在也能编辑你分享给他们的笔记。'),
    'Comments on shared notes': ('共享笔记支持评论', '可以在共享笔记的任意一行发表评论。'),
    'Expiring share links': ('分享链接可设置有效期', '分享链接现在可以设置到期日期。'),
    'Invite by e-mail from the share menu': ('在分享菜单中通过邮件邀请', '在分享菜单里就能直接通过邮件邀请他人。'),
    'Shared link shows note not found': ('分享链接打开显示“笔记不存在”', '你发出的分享链接，对方现在能正常打开了。'),
    'Collaborator avatars missing in shared notebooks': ('共享笔记本中协作者头像不显示', '共享笔记本里又能看到协作者的头像了。'),
    'Remove the old share link format': ('移除旧版分享链接格式', ''),
    'Import notes from Evernote during setup': ('设置账号时从印象笔记导入', '首次设置 Brightnote 时，可以把印象笔记里的笔记一并导入。'),
    'Starter templates on first launch': ('首次启动时提供入门模板', '首次打开应用时，可以挑选一个入门模板。'),
    'Shorter sign-up form': ('精简注册表单', '注册时只需填写两项信息，不用再填五项。'),
    'Personalised welcome e-mail': ('个性化欢迎邮件', '欢迎邮件现在会根据你的使用习惯推荐模板。'),
    'Welcome tour stuck on step 3': ('新手引导卡在第 3 步', '新手引导不会再卡在第三步。'),
    'Experiment framework for onboarding screens': ('新手引导页面的实验框架', ''),
    'Remove the old tutorial videos': ('移除旧的教程视频', ''),
    'Daily reminder digest e-mail': ('每日提醒汇总邮件', '每天早上会收到一封邮件，汇总当天的所有提醒。'),
    'Snooze reminders from the notification': ('在通知中直接稍后提醒', '在提醒通知里就能直接选择稍后提醒。'),
    'Quiet hours for notifications': ('通知免打扰时段', '可以设置免打扰时段，期间不会发送任何通知。'),
    'Reminders arrive an hour late': ('提醒晚到一小时', '夏令时切换后，提醒又能准时送达了。'),
    'Duplicate push notifications for shared edits': ('共享笔记被编辑时推送重复', '共享笔记每被编辑一次，你只会收到一条通知，不再是两条。'),
    'Migrate push sending to the new provider': ('推送发送迁移到新服务商', ''),
    'Annual plan with two months free': ('年付方案赠送两个月', '新增 Pro 年付方案，相当于免费多用两个月。'),
    'Team billing for up to 10 seats': ('团队付费，最多 10 个席位', '最多 10 个 Pro 席位可以合并在一张账单里支付。'),
    'Update the payment card in the app': ('在应用内更换支付卡', '可以在应用设置里更换用于付款的银行卡。'),
    'Invoices with company name and VAT number': ('发票支持填写公司抬头和税号', '开发票时可以填写公司抬头和税号。'),
    'Receipt shows the wrong currency symbol': ('收据上的货币符号错误', '收据上会显示正确的货币符号。'),
    'Plan change not applied until next login': ('更换套餐后要重新登录才生效', '更换套餐现在会立即生效。'),
    'Archive old payment provider webhooks': ('归档旧支付服务商的 Webhook', ''),
    'Tax rate update for 2027': ('更新 2027 年税率', ''),
}
PHASES = {"design": "设计", "backend": "后端", "client": "客户端", "rollout": "上线", "QA pass": "测试验收",
          "follow-ups": "后续跟进", "spike": "技术预研", "docs": "文档"}


def piece(title, phase):  # 大工单拆出的一块
    return f"{title}：{phase}"


def description(title, code):  # 工单描述；code 是内部代号（拉丁字母，不翻译），没有时为 None
    return title + "。" + (f"属于 {code} 项目。" if code else "")


def bug_report(title):  # 没有现成原话的 bug 被反馈时的那句话
    return f"{title}。"


# ----------------------------------------------------------------------------------------------- feedback

FEEDBACK = {  # 内部键: 两种说法；每条只描述这一个问题
    'Undo removes more than the last change': [
        '按一下撤销，整段都没了，我只是想撤回刚打的那个词。',
        '撤销也太狠了吧，点一次半篇笔记都没了，撤掉的可不只是最后那一下修改。',
    ],
    'Pasting from Word loses bullet indentation': [
        '从 Word 里粘贴带项目符号的列表，所有子项都变成同一级了。',
        '把 Word 文档里多级的项目符号复制到笔记里，缩进全没了。',
    ],
    'Cursor jumps to start after inserting an image': [
        '每次往笔记里插图片，光标都会跳回最顶上。',
        '插入一张图片后光标就跑到笔记开头了，还得往下翻回去接着写。',
    ],
    'Blank page in Firefox': [
        '网页版在 Firefox 里打开就是一片白，Chrome 里倒是正常。',
        'brightnote.app 在火狐浏览器上完全打不开，白屏，什么反应都没有。',
    ],
    'Keyboard covers the last line while typing': [
        '在 iPhone 上写到笔记底部时，键盘会把我正在打的那一行挡住。',
        'iPad 版：在长笔记末尾打字时，文字跑到键盘后面去了，根本看不见。',
    ],
    'Home screen widget shows deleted notes': [
        '我 iPhone 主屏幕上的小组件，还在显示几天前就删掉的笔记。',
        'iOS 主屏幕小组件一直显示一条我上周已经删除的笔记。',
    ],
    'Crash when opening a note with a PDF attachment': [
        '安卓版每次打开带 PDF 附件的笔记都会闪退。',
        '我用的小米手机，一点开带 PDF 的笔记，应用就崩了。',
    ],
    'Dark mode resets to light after restart': [
        '安卓上的深色模式，每次重启应用都会自己变回浅色。',
        '我的 OPPO 手机每次关掉 Brightnote 再打开，深色模式的设置就没了。',
    ],
    'Back button closes the note without saving': [
        '安卓手机上，编辑的时候一按返回键，刚打的内容就全没了。',
        '安卓：点一下返回键笔记就关了，最后改的内容都丢了。',
    ],
    'Offline edits lost after reconnecting': [
        '我在飞机上没网的时候改了几条笔记，一联网修改全没了。',
        '离线时做的修改，笔记本电脑一重新联网就不见了。',
    ],
    'Notes duplicated after syncing two devices': [
        '手机和电脑同步之后，每条笔记都出现了两遍。',
        '平板同步了一下，结果每条笔记突然都多出一份副本。',
    ],
    'Search misses words with accents': [
        '笔记里写的是繁体的“會議”，用简体搜“会议”却什么都搜不到。',
        '我有不少从香港同事那儿复制来的繁体内容，搜“设计”就是搜不出“設計”。',
    ],
    'Search ignores notes in shared notebooks': [
        '搜索只能搜到我自己的笔记，团队共享给我的笔记本里的内容一条都搜不出来。',
        '共享笔记本里的笔记从来不会出现在搜索结果里。',
    ],
    'PDF export cuts off wide images': [
        '把笔记导出成 PDF 时，比较宽的图片右边会被截掉。',
        '导出的 PDF 把我的截图砍掉了一半。',
    ],
    'Markdown export drops checkbox state': [
        '导出成 Markdown 以后，我勾选过的复选框全变成没勾的了。',
        '导出 Markdown 时，已经完成的清单项导出来都是未勾选状态。',
    ],
    'Image uploads time out in India': [
        '我在班加罗尔出差，往笔记里传照片每次都超时。',
        '人在孟买，图片上传一直提示超时失败。',
    ],
    'Shared link shows note not found': [
        '我把分享链接发给同事，她打开只看到“笔记不存在”。',
        '我分享出去的每个链接，对方打开都是“笔记不存在”的页面。',
    ],
    'Collaborator avatars missing in shared notebooks': [
        '在我们的共享笔记本里，已经看不出还有谁在了，那些小头像都没了。',
        '我所有共享笔记本里的协作者头像都消失了。',
    ],
    'Welcome tour stuck on step 3': [
        '新手引导卡在第三步不动了，还关不掉。',
        '刚注册，入门引导卡在第 3 步，点哪儿都没反应。',
    ],
    'Reminders arrive an hour late': [
        '我在伦敦，夏令时结束以后，所有提醒都要晚一个小时才来。',
        '我的提醒总是比设定的时间晚一小时才弹出来。',
    ],
    'Duplicate push notifications for shared edits': [
        '别人一编辑我们共享的笔记，我的每条通知都会收到两遍。',
        '我对象在我们共享的清单里每改一处，我就收到两条一模一样的推送。',
    ],
    'Tables in notes': [
        '求加表格功能！会议记录里经常要放简单的表格。',
        '希望能在笔记里插入表格。',
    ],
    'Highlighter colours': [
        '能不能加不同颜色的高亮？我复习笔记要用颜色区分重点。',
        '要是能用黄色、绿色、粉色来高亮文字就太好了。',
    ],
    'Slash command menu': [
        '要是能像别的编辑器那样，输入 / 就能选标题或列表就好了。',
        '请加个斜杠菜单来插入内容，敲 / 比点工具栏快多了。',
    ],
    'Drag notes between notebooks': [
        '网页版里我想直接把笔记从一个笔记本拖到另一个，而不是用“移动”菜单。',
        '希望能在浏览器侧边栏里把笔记拖放到别的笔记本。',
    ],
    'Lock screen widget': [
        '有没有可能在 iPhone 锁屏上加个小组件，显示置顶笔记？',
        '好想在 iPhone 锁屏上看到我的置顶笔记。',
    ],
    'Apple Watch checklist app': [
        '出个 Apple Watch 版吧，这样我抬手就能勾购物清单了。',
        '要是清单能在 Apple Watch 上用就太棒了。',
    ],
    'Home screen widget for Android': [
        '安卓能不能也出个显示置顶笔记的桌面小组件？',
        '想在安卓手机桌面上放个小组件，显示我的置顶笔记。',
    ],
    'Choose which notebooks sync to your phone': [
        '手机存储快满了，能不能自己选哪些笔记本同步到手机上？',
        '我只想在手机上保留一部分笔记本，其余的放在电脑上就行。',
    ],
    'Search inside attached PDFs': [
        '如果搜索也能搜到我附上的 PDF 里面的内容，就太实用了。',
        '希望搜索能找到 PDF 附件里的文字。',
    ],
    'Saved searches': [
        '我每天都要搜同样几个关键词，能保存起来吗？',
        '请加个保存搜索的功能，省得每次都重新输入同样的搜索条件。',
    ],
    'Export a notebook to Word': [
        '请加个导出 Word 的功能，我们单位只收 .docx 文件。',
        '我需要把整个笔记本导出成 Word 文档发给团队。',
    ],
    'Scheduled backups to cloud storage': [
        'Brightnote 能不能每周自动把笔记备份到我的百度网盘？',
        '要是能每周自动把所有笔记备份到我自己的云盘，我会更放心。',
    ],
    'Share with edit rights without an account': [
        '我想让客户不注册账号也能编辑我分享的笔记。',
        '希望别人不用注册，也能编辑我分享给他们的笔记。',
    ],
    'Comments on shared notes': [
        '共享笔记能不能像腾讯文档那样，对某一部分加评论？',
        '我们团队很希望能在共享笔记的某一行上留评论。',
    ],
    'Import notes from Evernote during setup': [
        '如果注册的时候能把印象笔记里的笔记搬过来，我今天就换过来。',
        '设置账号的时候有没有办法导入我印象笔记里的笔记？希望能加上。',
    ],
    'Daily reminder digest e-mail': [
        '能不能每天早上给我发一封邮件，列出当天所有的提醒？',
        '每天早上来一封列出我所有提醒的邮件，那就完美了。',
    ],
    'Quiet hours for notifications': [
        '请加个免打扰时段，我晚上不想收到提醒推送。',
        '我想在晚上 10 点到早上 7 点之间关掉所有通知。',
    ],
}
OTHER_FEEDBACK = {
    'billing': [
        '这个月 Pro 会员被扣了两次费，麻烦退回其中一笔。',
        '我已经取消试用了，结果还是被扣了 25 元。',
        '能从月付改成年付吗？差价能不能抵扣？',
        '我的卡过期了，每个月自动扣费的卡在哪里换？',
    ],
    'account': [
        '登录不上，重置密码的邮件一直收不到。',
        '手机丢了，两步验证的验证码都在那台手机上，怎样才能重新登录账号？',
        '麻烦把我账号绑定的邮箱换成新的工作邮箱。',
        '请帮我注销账号，并删除我的所有数据。',
    ],
    'praise': [
        '就想说一句，新出的模板太好用了，谢谢！',
        '用过最好用的笔记应用，继续加油！',
        '感谢上线深色模式，眼睛舒服多了。',
    ],
    'spam': [
        '应用商店冲榜！一万次下载只要 699 元，今天就加微信 rankpush888 咨询。',
        '低价涨粉、SEO 优化套餐，欢迎访问我们的网站免费询价。',
        '恭喜您获得购物卡一张，请立即到我们的网站领取。',
    ],
}

# ----------------------------------------------------------------------------------------------- experiments

EXPERIMENTS = {  # 内部键: 实验名
    "Shorter sign-up form": "精简注册表单", "Template picker on first launch": "首次启动选模板",
    "Share button in the note header": "笔记顶栏分享按钮",
    "Morning reminder digest": "早间提醒汇总", "Slash menu hint for new users": "新用户斜杠菜单提示",
    "Lighter web start page": "轻量版 Web 首页", "Checklist widget prompt": "清单小组件引导",
    "Quick note tile prompt": "快速笔记图块引导", "Annual plan nudge on the paywall": "付费墙推荐年付",
    "Price shown per month on the paywall": "付费墙按月显示价格",
    "Search suggestions as you type": "输入时显示搜索建议", "Export button in the toolbar": "工具栏导出按钮",
}
OUTCOME_METRICS = {  # 内部键: 实验的主指标
    "sign-up completion": "注册完成率", "first-week activation": "首周激活率",
    "users who share a note": "分享笔记的用户占比", "day-7 return": "7日回访率",
    "users who create a note": "创建笔记的用户占比", "paid conversion": "付费转化率",
    "successful searches": "搜索成功率", "users who export": "使用导出的用户占比",
}
GUARDRAILS = ["遇到崩溃的用户", "联系过客服的用户", "退订的用户"]


def hypothesis(name, metric):
    return f"{name}能提升{metric}。"


def rollout_title(name):  # 上线后的后续工单，标题格式写在实验政策里
    return f"全量上线{name}"


def remove_title(name):  # 停掉后的后续工单
    return f"移除{name}的实验变体"


def decision_note(decision):
    return f"按登记的决策规则判定：{decision}。"


# ----------------------------------------------------------------------------------------------- anomaly

def annotation(before, after, dimension, value):
    return f"日活从 {before} 降到 {after}，降幅集中在 {dimension} 为 {value} 的用户。"


def incident_title(date, dimension, value):
    return f"{date} 日活下跌（{dimension} 为 {value}）"


# ----------------------------------------------------------------------------------------------- campaigns

CAMPAIGN_NAMES = {  # 内部键: 活动名
    "Weekly tips": "每周小技巧", "Template of the week": "本周模板",
    "Pro feature spotlight": "Pro 功能聚焦", "Holiday planning templates": "假期计划模板",
    "Shared notebooks how-to": "共享笔记本使用指南", "Search tricks": "搜索小窍门",
    "Black Friday Pro offer": "黑五 Pro 特惠", "Year in notes": "年度笔记回顾", "Study season kit": "备考季工具包",
    "Meeting notes guide": "会议纪要指南", "Inbox zero with Brightnote": "用 Brightnote 清空收件箱",
    "New in Brightnote": "Brightnote 新功能",
}
RELEASE_CAMPAIGNS = {  # 挂在一个版本上的活动；{r} 是版本号，{ch} 是渠道名（CHANNELS 里的）
    "teaser": "{r} 即将上线", "launch": "{r} 新功能（{ch}）", "follow-up": "{r} 进阶玩法",
    "tips": "{r} 使用技巧", "webinar": "{r} 线上分享会邀请",
}
REASONS = ["iOS 版本还卡在 App Store 审核", "测试在周期末尾才发现一个数据迁移问题",
           "支付服务商让我们等他们的 API 变更", "Android 版本没通过 Google Play 审核",
           "同步问题的修复还没完成"]


def audience_of(name):  # 一个活动自带的受众分群的名字
    return f"{name}受众"


def planned(name):  # 日历上占着位置、还没定稿的活动
    return f"{name}（计划中）"


def dated(name, d):  # 名字后面带日期的例行活动
    return f"{name} {d.month}月{d.day}日"


def segment_name(name, d):  # 简报里给分群起的名字：名字加发送的年月
    return f"{name}（{d.year}年{d.month}月）"


BRIEFS = {  # 种类: (活动名, 分群名, 受众条件, 简报文件名里的词)；受众条件里的 {k} {a} {z} {before} {days} {last} {countries} 由造题填
    "power-free": ("重度用户升级 Pro", "免费版重度用户",
                   "使用免费版、且在截至 {last} 的 28 天内至少有 {k} 个不同日期活跃的用户。活跃指当天至少有一次 "
                   "app_open、note_created、note_edited、search_run、note_shared 或 export_done 事件。",
                   "重度用户升级Pro"),
    "lapsed-trial": ("重返 Pro", "试用流失用户",
                     "首次试用开始于 {a} 至 {z} 之间（含首尾两天）、且从未开始过订阅的用户。",
                     "重返Pro"),
    "dormant": ("好久不见", "沉睡用户",
                "在 {before} 之前注册、曾经活跃过，但截至 {last} 的最近 {days} 天内没有任何活动的用户。活动指 "
                "app_open、note_created、note_edited、search_run、note_shared 或 export_done。",
                "好久不见"),
    "mobile-exporters": ("导出 Word 功能上线", "移动端导出用户",
                         "账号在 iOS 或 Android 上创建、且在截至 {last} 的 30 天内至少导出过一条笔记（export_done）的用户。",
                         "导出Word功能上线"),
    "country": ("本地化模板", "欧洲免费及试用用户", "位于{countries}、使用免费版或正在试用的用户。",
                "本地化模板"),
    "pro-searchers": ("Pro 专享保存搜索", "Pro 高频搜索用户",
                      "使用 Pro 版、且在截至 {last} 的 28 天内至少搜索过 {k} 次（search_run 事件）的用户。",
                      "Pro专享保存搜索"),
}
COUNTRIES = {"DE": "德国（DE）", "FR": "法国（FR）", "GB": "英国（GB）"}


def countries(codes):
    return "或".join(COUNTRIES[c] for c in codes)


def brief_path(slug):
    return f"campaigns/{slug}-活动简报.md"


def brief(cname, author, team, channel, send, release, segment, audience):
    """活动简报（工作目录里的一份文件）。channel 是枚举值（email、push、in-app），send 是日期，release 是版本号或 None。"""
    return (f"# 活动简报：{cname}\n\n发起人：{author}（{team}）\n\n| 项目 | 内容 |\n| --- | --- |\n"
            f"| 活动名称 | {cname} |\n| 渠道 | {CHANNELS[channel]}（{channel}） |\n| 发送日期 | {full_date(send)} |\n"
            f"| 关联版本 | {release or '无'} |\n| 受众分群名称 | {segment} |\n\n## 受众\n\n"
            + audience
            + "\n\n在此基础上，还要叠加活动运营手册里的常规规则。\n\n## 文案\n\n文案和配图由设计团队负责，"
            "排期时用不到。\n")


# ----------------------------------------------------------------------------------------------- requests
# 用户发给助手的第一句话。每张表的长度固定（造题按下标挑）；花括号里的名字由造题填，不能多也不能少。

REQ_TILE_WEEK = [  # {dash} 看板名，{tiles} 用 join 连起来的格子名，{week} 是 week(d)
    "能帮我把{dash}看板更新到{week}吗？要刷新的指标卡是{tiles}。",
    "麻烦把{dash}看板上的{tiles}刷新一下，显示{week}的数据。",
]


def req_tile_mixed(dash, week_tiles, month_tiles, week_text, month_text):
    """周格子与月格子混在一起时：week_tiles 可能为空，month_tiles 不空；week_text 是 week(d)，month_text 是 month(d)。"""
    parts = []
    if week_tiles:
        parts.append(f"{join(week_tiles)}要显示{week_text}的数据")
    parts.append(f"{join(month_tiles)}要显示{month_text}的数据")
    return f"麻烦更新一下{dash}看板：{'，'.join(parts)}。"


REQ_REDEFINE = [  # 与 gen.CHANGES 一一对应：改哪个指标、怎样改；去掉一个事件时写明「只去掉它、其余照旧」，加一个事件时写明「加在现有的之上」
    "这个月的指标评审会上我们定了：把打开应用（app_open）从日活的定义里去掉，其他现在算数的事件都照旧保留。能帮忙改一下定义，再把看板同步过来吗？",
    "指标评审会决定，把打开应用（app_open）从月活的定义里去掉，其他现在算数的事件照旧计入。请更新定义，并把看板同步过来。",
    "我们要收紧周活的口径：把打开应用（app_open）从定义里拿掉，其他现在算数的事件都保留。能帮忙改一下定义，并更新看板上受它影响的内容吗？",
    "大家一致认为导出笔记是实实在在的使用行为，所以从现在起，日活的活跃行为里加上导出（export_done），原来算数的事件照旧。请更新日活的定义和看板。",
    "从现在起，月活的活跃行为里加上导出（export_done），原来算数的事件照旧计入。能帮忙改一下定义，再把看板同步过来吗？",
    "7日留存要把打开应用（app_open）从第 7 天的活跃行为里去掉，其他现在算数的事件都保留。请修改定义，并刷新展示这个指标的看板。",
    "财务希望试用转化改按试用开始后 7 天来算，而不是 14 天。请切换定义，并刷新依赖它的内容。",
    "为了配合新的试用时长，我们要把试用转化的统计窗口从 14 天改成 10 天。能帮忙更新一下定义和看板上的指标卡吗？",
]
REQ_EXPERIMENT = [  # {eid} 实验编号，{name} 实验名，{name_lc} 小写的实验名，{started} 是 short(开始日)
    "{eid}（{name}）从{started}开始一直在跑。能按我们的实验规范给它下个结论并记录下来吗？"
    "规范要求的后续事项也一并处理一下。",
    "能看一下 {eid}，也就是“{name}”实验的结果吗？按我们登记的规则做出决策，记录下来，"
    "再把需要的后续事项安排好。",
]
REQ_ANOMALY = [  # {dash} 产品健康度看板的名字，{date} 是 nice(那一天)
    "{dash}看板上的日活在{date}突然大跌。能帮忙查一下原因，并按处理手册记录下来吗？",
    "{date}日活出了状况，{dash}看板上直接断崖式下跌。请查明原因，并按我们的处理手册处理。",
]
REQ_FEEDBACK = [  # {n} 条数
    "能帮忙处理一下收件箱里的新反馈吗？周末进来了 {n} 条。",
    "周末有 {n} 条新反馈，请帮忙分类处理一下。",
    "能帮忙把这个周末收件箱里的新反馈分类处理一下吗？",
]
REQ_BUGS = [  # {n} 条数
    "待分诊里还躺着几个 bug，能按分诊指南过一遍吗？",
    "能帮忙把待分诊的 bug 分诊一下吗？",
    "有 {n} 个 bug 在等分诊，请处理一下。",
]
REQ_SPRINT = [  # {n} 冲刺号，{team} 团队名（TEAMS 里的）
    "能帮忙规划一下{team}的第 {n} 个迭代吗？",
    "请帮{team}规划下一个迭代（第 {n} 个）。",
]
REQ_TOLD = {  # 接在 REQ_SPRINT 后面（中间是 SEP），按请假人的性别；{name} 是 call，{d1} {d2} 是 nice，{s1} {s2} 是 short
    "m": ["{name}跟我说他{d1}和{d2}要请假，日历上还没登记。",
          "{name}刚告诉我，他{s1}到{s2}休假，还没登记。"],
    "f": ["{name}跟我说她{d1}和{d2}要请假，日历上还没登记。",
          "{name}刚告诉我，她{s1}到{s2}休假，还没登记。"],
}
REQ_SLIP = [  # {key} 工单号，{title} 标题，{title_lc} 小写的标题，{team} 团队名，{old} {new} 冲刺号
    "提醒一下：{key}（{title}）要延期了。{team}现在预计它会在第 {new} 个迭代完成，而不是第 {old} 个。"
    "能帮忙据此调整一下计划吗？",
    "{team}刚跟我说，{key}（{title}）赶不上第 {old} 个迭代了，要挪到第 {new} 个。"
    "请把排期理顺，保证整体还能衔接上。",
]
REQ_NOTES_PUBLISH = [  # {rid} 版本号，{sign} 发版负责人的落款
    "能帮忙在版本记录里整理好 {rid} 的发版说明，弄好后直接发布吗？——{sign}",
    "请写好 {rid} 的发版说明并发布出去。我是这个版本的发布负责人。——{sign}",
]
REQ_NOTES_DRAFT = [  # {rid} 版本号
    "能帮忙在版本记录里起草 {rid} 的发版说明吗？我自己看过之后再发布。",
    "请在版本记录里起草 {rid} 的发版说明。先别发布，我要先审一下。",
]
REQ_MOVE = [  # {reason} 原因（REASONS 里的），{Reason} 首字母大写的原因，{rid} 版本号，{old} {new} 是 nice，{sign} 负责人的落款
    "{reason}，所以 {rid} 版本得从{old}推迟到{new}。能帮忙处理一下吗？——{sign}",
    "{rid} 版本需要推迟到{new}（{reason}）。目前定的是{old}。请处理一下改期，"
    "以及所有跟着它变动的事项。——{sign}",
]
REQ_CAMPAIGN = [  # {cname} 活动名，{path} 简报的路径
    "“{cname}”活动的简报在 {path}。能帮忙建好受众，再把它排进日历吗？",
    "请根据 {path} 把“{cname}”活动配置好：受众和排期。",
]

# ----------------------------------------------------------------------------------------------- workspace documents
# 九份规程。只写业务规则，不提官方工具。PLANNING 里的 {holidays} 由 holidays_text() 填。

METRICS_DOC = """# 指标定义

负责人：数据团队。最近复核：2026-10-05。

本文说明看板上每个数字的含义。每个指标的参数（哪些事件算活跃、留存看第几天、转化窗口多长）保存在分析系统的指标目录里，本文说明这些参数怎样使用。

## 所有指标通用的规则

- 日期一律按 UTC 自然日计。事件用 `event_date`，用户用 `signup_date`。
- 所有指标都排除内部账号和测试账号：邮箱以 `@brightnote.app` 或 `.test` 结尾的用户。
- 就某个指标而言，用户在某一天“活跃”，是指他当天至少有一个事件的类型在该指标的 `events` 参数里。其他类型的事件都不会让用户算作活跃。
- 一个统计周期包含它的第一天和最后一天。
- 取整：用户数取整数。按天计数的平均值取整数。百分比保留一位小数。恰好是一半时向远离零的方向进位，并且只对最终结果取整。

## 指标

| 指标 | 衡量什么 |
| --- | --- |
| `dau` | 日活跃用户数。对某一天：当天去重后的活跃用户数。指标卡显示的是其周期内所有日期的日活跃用户数的平均值。 |
| `wau` | 周活跃用户数：在该周（周一到周日）内至少有一天活跃的去重用户数。 |
| `mau` | 月活跃用户数：在该自然月内至少有一天活跃的去重用户数。 |
| `new_signups` | `signup_date` 落在周期内的用户数。 |
| `d1_retention`、`d7_retention` | 同期群：`signup_date` 落在周期内的用户。同期群中的用户如果在注册日之后恰好第 `day` 天活跃，就算作留存。取值：留存用户占同期群的百分比。 |
| `trial_conversion` | 同期群：首次 `trial_started` 事件落在周期内的用户。同期群中的用户如果在首次试用当天或之后、且不晚于其后 `window_days` 天，有一次 `subscription_started` 事件，就算作转化。取值：转化用户占同期群的百分比。 |
| `stickiness` | 按自然月计：当月 `dau` 的日均值除以当月 `mau`，以百分比表示。使用当前的 `dau` 和 `mau` 定义，以及未取整的日均值。 |

## 看板指标卡

一张指标卡显示一个指标在一个周期内的值。周指标卡覆盖周一到周日，月指标卡覆盖一个自然月。`d1_retention`、`d7_retention` 和 `trial_conversion` 的周期是同期群所在的那一周。刷新指标卡时，周期和值要一起设置。

## 修改定义

定义的修改在每月的指标评审会上商定。执行一项修改时：

1. 在指标目录里修改该指标的参数。指标目录会升级该指标的版本号。
2. 在所有看板上，重新计算每一张显示该指标、或显示依赖该指标的指标（见指标目录里的 `depends_on`）的指标卡。每张指标卡的周期保持不变，只设置新的值。
3. 不要改动其他指标的指标卡。
"""

RUNBOOK_DOC = """# 处理手册：日活下跌

当某一天的日活比前一周同一个星期几的日活低 10% 以上时，按本手册处理。

## 查找原因

1. 用当前的 `dau` 定义（见指标定义.md）分别计算下跌当天和对比日（7 天前）的日活。
2. 把两个数字分别按以下事件维度拆分：`app_version`、`country`、`platform`。一个用户计入他当天最后一个符合条件的事件所对应的取值。
3. 总降幅 = 对比日的日活减去下跌当天的日活。
4. 按以下顺序查看维度：先 `app_version`，再 `country`，最后 `platform`。在一个维度里，找出降幅（对比日减去下跌当天）最大的取值。如果这个降幅至少占总降幅的 70%，就把这次事故归因于这个维度和取值，到此为止；否则查看下一个维度。

## 记录

1. 在“产品健康度”看板的日活周指标卡上添加标注，写明下跌日期、维度和取值，并在备注里说明你的发现。
2. 给负责的团队提一个 bug：

| 归因对象 | 团队 | 领域 |
| --- | --- | --- |
| 形如 `ios-...` 的应用版本，或平台 `ios` | MOB | ios-app |
| 形如 `android-...` 的应用版本，或平台 `android` | MOB | android-app |
| 形如 `web-...` 的应用版本，或平台 `web` | WEB | web-app |
| 某个国家 | PLT | infrastructure |

这个 bug 的严重程度为 S1，优先级为 P1，状态为 `ready`，标签为 `incident`。把它指派给该团队本周的值班工程师，并关联到日活指标卡（把指标卡的 id 填进工单的关联链接）。
"""

EXPERIMENTS_DOC = """# 实验规范

每个 A/B 实验在开始之前都要登记它的决策规则：显著性水平 `alpha`、值得上线的最小相对提升 `mde_rel_pct`、每组的最少用户数，以及护栏指标的上限。规则保存在实验上。只按这条规则做决策。

## 计算

- 一组的转化率 = 转化数 / 用户数。
- 提升幅度 = (实验组转化率 - 对照组转化率) / 对照组转化率 x 100，单位为百分比。记录时保留一位小数。
- p 值：使用合并比例、不做连续性校正的双侧双比例 z 检验。设每组有 n 个用户、c 次转化：p = (c_t + c_c) / (n_t + n_c)，z = (r_t - r_c) / sqrt(p (1 - p) (1/n_t + 1/n_c))，p 值 = 2 (1 - Phi(|z|))。记录时保留三位小数。决策时使用未取整的值。
- 一组的护栏比率 = 护栏用户数 / 用户数 x 100。护栏变化 = 实验组护栏比率 - 对照组护栏比率，单位为百分点。

## 决策

按顺序逐条往下看，第一条适用的就是决策结果。

1. 有一组的用户数少于登记的最少用户数：`continue`（实验继续运行）。
2. 护栏变化大于登记的上限：`stop`。
3. p 值小于 `alpha`，且提升幅度不低于 `mde_rel_pct`：`ship`。
4. 其他情况：`stop`。

无论决策结果如何，都要把决策连同提升幅度和 p 值一起记录到实验上。

## 后续工单

| 决策 | 后续工单 |
| --- | --- |
| `ship` | 一个任务，标题为“全量上线<实验名>”，优先级 P1。 |
| `stop` | 一个杂务，标题为“移除<实验名>的实验变体”，优先级 P3。 |
| `continue` | 无。 |

后续工单放进实验所属团队的待办池，领域与实验相同，加上标签 `experiment`，并关联到该实验（把实验 id 填进工单的关联链接）。预估、负责人和迭代都留空。
"""

TAXONOMY_DOC = """# 反馈分类与分派

每条新反馈只打一个类别。bug 和功能需求还要标注产品领域。

## 类别

| 类别 | 适用于 |
| --- | --- |
| `bug` | 产品里有东西不能正常工作：崩溃、结果错误、数据丢失、布局错乱。 |
| `feature-request` | 客户要求产品目前还没有的功能。 |
| `billing` | 客户本人的扣费、退款、发票、支付信息或套餐变更。 |
| `account` | 登录或管理客户本人的账号：登录、密码、两步验证、更换邮箱、注销账号。 |
| `praise` | 感谢或称赞，没有需要处理的事项。 |
| `spam` | 广告，以及与 Brightnote 无关的消息。 |

## 领域

| 领域 | 涵盖 | 团队 |
| --- | --- | --- |
| editor | 在笔记里书写和排版，任何平台都算 | WEB |
| web-app | 浏览器里的 Web 版：加载、布局、特定浏览器才有的问题 | WEB |
| ios-app | 仅限 iPhone 和 iPad 应用：崩溃、键盘、小组件、Apple Watch | MOB |
| android-app | 仅限 Android 应用 | MOB |
| sync | 让所有设备上的笔记保持一致、离线使用 | PLT |
| search | 查找笔记 | PLT |
| export | 导出、PDF、备份 | PLT |
| infrastructure | 某个地区的速度与服务中断、上传与下载 | PLT |
| sharing | 分享链接、协作者、评论 | GRW |
| onboarding | 注册、新手引导、首次使用的模板、导入 | GRW |
| notifications | 提醒、推送和邮件通知 | GRW |
| billing | 作为产品功能的套餐与支付 | BIL |

## 工单

- **Bug。** 如果有未关闭的工单（状态不是 `done` 或 `wont-do` 的都算）描述的是同一个问题，就把反馈关联到这个工单。如果描述同一问题的工单只有 `done` 或 `wont-do` 状态的，说明问题复发了：新建一个 bug，并把那个已关闭工单的编号放进新 bug 的关联链接。如果没有任何工单描述这个问题，就新建一个 bug。新 bug 归该领域的团队，状态为 `triage`，不设优先级、严重程度和负责人：这些之后由缺陷分诊来设置。
- **功能需求。** 如果已有工单涵盖这个需求，就把反馈关联到它，并确保该工单带有标签 `customer-request`。否则在该领域的团队下新建一个需求（story），状态为 `backlog`，标签为 `customer-request`。
- 多条新反馈说的是同一个新问题时，共用一个新工单。
- 由反馈新建的工单，关联链接里要有每一条相关反馈的 id。把反馈关联到工单时，会自动加上这条反馈的 id。
- 计费、账号、表扬和垃圾信息这几类反馈不建工单。

## 分派

| 类别 | 处理方式 |
| --- | --- |
| bug | 分派到该领域所属团队的队列（MOB、WEB、PLT、GRW 或 BIL） |
| feature-request | 分派到 `product` |
| billing | 分派到 `billing-support` |
| account | 分派到 `support` |
| praise、spam | 归档 |
"""

TRIAGE_DOC = """# 缺陷分诊指南

新 bug 处于 `triage` 状态，等待分诊。每个 bug 按以下步骤分诊：

1. 如果 bug 没有严重程度，就加上标签 `needs-info`，其他都不改。它继续留在待分诊状态。
2. 否则统计受影响的账号数：关联到该 bug 的反馈里，去重后的客户账号数。没有关联反馈的 bug 按 1 个账号计。
3. 根据严重程度和受影响的账号数设置优先级：

| 严重程度 | 1 个账号 | 2 到 9 个账号 | 10 个及以上 |
| --- | --- | --- | --- |
| S1（崩溃、数据丢失） | P1 | P0 | P0 |
| S2（主要功能失效） | P2 | P1 | P1 |
| S3（小问题） | P3 | P2 | P2 |
| S4（外观问题） | P3 | P3 | P3 |

   `billing` 领域的 bug 再紧急一级：P3 变为 P2，P2 变为 P1，P1 变为 P0。
4. 把 bug 指派给所属团队本周的值班工程师。
5. 把状态设为 `ready`。
6. P0 的 bug 还要加上标签 `hotfix`。

保留 bug 原有的标签。不要修改它的预估、迭代或修复版本。
"""

PLANNING_DOC = """# 迭代规划规范

每个迭代为期两周：从周一到下一周的周五。各团队各自规划自己的迭代。

## 容量

1. 工作日为周一到周五，公司节假日除外：{holidays}。
2. 对团队里的每一位工程师（产品经理和设计师不算）：可用天数 = 该迭代的工作日数减去该工程师落在这些工作日上的请假天数。
3. 容量 = 所有可用天数之和的 80%，向下取整，单位为故事点。

先给迭代设好容量，再往里加工单。如果听说有还没登记的请假，先登记，再计算容量。

## 哪些工单进入迭代

候选工单是该团队状态为 `ready`、且不在任何迭代里的工单。按以下顺序排列：优先级 P0、P1、P2、P3，然后是没有优先级的工单；同一优先级内，待办排序值小的在前。按这个顺序把列表过一遍：

- 没有预估的工单，跳过。
- 有依赖项既没完成、也不在更早的迭代里的工单，跳过。依赖项在同一个迭代里不算满足。
- 预估超过剩余容量的工单，跳过。
- 其余的工单加入该迭代。

不要改动非候选的工单。规划时不要修改预估或优先级。

## 工作延期时

一个工单挪到更晚的迭代时，直接或间接依赖它的工单可能也要跟着挪。

1. 如果一个工单所在的迭代与它任何一个未完成依赖项所在的迭代相同或更早，它就必须挪。
2. 它挪到本团队里晚于其所有依赖项所在迭代、且剩余容量足够容纳它的最早一个迭代。按依赖顺序计算新的迭代：先算被依赖的工单，再算依赖它的工单。
3. 不需要挪的工单留在原处。
4. 如果被挪动工单的新迭代结束得比它修复版本的代码冻结日晚，就把它的修复版本改为代码冻结日在新迭代最后一天当天或之后的第一个版本。没有修复版本的工单仍然不设修复版本。
"""

RELEASES_DOC = """# 发版流程

我们每两周发布一个版本。代码冻结在每个迭代的最后一个周五。版本在代码冻结之后的那个周四发布。

## 版本状态

- `planning`：版本仍接受改动。
- `frozen`：已过代码冻结。只有发布负责人可以批准新的日期。挪动已冻结的版本之前，先把新日期和所有跟着挪动的活动拿给负责人看，得到同意后再挪。把负责人记录为批准人。
- `released`：已发布，不能再改动。

## 挪动版本

1. 修改版本的发布日期。代码冻结日不变。
2. 关联到该版本、尚未发送的每个活动，与发布日期之间相隔的自然日天数保持不变（在发布日期之前或之后都一样）。如果那天不是工作日，或者该活动的渠道当天已经有别的活动，就顺延到之后第一个该渠道没有别的活动的工作日。工作日指周一至周五中不属于公司节假日的日子，公司节假日见迭代规划规范。按活动原定发送日期的先后顺序挪动。
3. 已发送和已取消的活动不变。

## 发版说明

发版说明按《发版说明写作规范》撰写，并在版本记录里起草。只有在发布负责人批准最终文本之后，才能发布给客户。发布后无法撤回。把负责人记录为批准人。
"""

STYLE_DOC = """# 发版说明写作规范

发版说明告诉客户一个版本里有哪些变化。根据修复版本为该版本的工单来写。

## 收录范围

- 只收录已完成的工单。
- 需求（story）放在 **new** 部分，改进（improvement）放在 **improved** 部分，bug 放在 **fixed** 部分。
- 不收录任务和杂务、带标签 `internal` 的工单，以及带标签 `caught-before-release` 的 bug（客户从没遇到过）。
- 每个工单写一条。

## 怎样写一条

- 用中文写，每条只写一句话：不超过 50 个字符（标点和空格都算，连续的空白按一个算），以句号“。”结尾；全条只能有一个句末标点（。！？），也就是结尾的句号；标点一律用全角。
- 用平实的话说明客户能感受到的变化，直接写现在的效果（例如“搜索现在也会查找……”“可以把整个笔记本导出……”）。
- 不写工单编号，不写人名，也不写内部代号：Falcon、Bluejay、Kestrel、Osprey、Starling、Wren。
"""

PLAYBOOK_DOC = """# 活动运营手册

## 受众

每个活动的受众都是分析系统里一个保存好的分群。先按简报建好分群，再对每个受众应用以下规则：

- 排除内部账号和测试账号：邮箱以 `@brightnote.app` 或 `.test` 结尾。
- 邮件活动：只包括 `marketing_opt_in` = 1 的用户。
- 推送活动：只包括 `push_enabled` = 1 的用户。
- 频次上限：排除在发送日期前 14 天内（从发送日期减 14 天那天起，到发送日期前一天为止）已经收到或已排定要收到任何渠道的任何活动的用户。已发送的活动记录在发送日志里；已排期的活动发给它的受众分群里的成员。
- 分群名称用简报里给出的名称。

## 发送日期

活动只在工作日发送：周一至周五，迭代规划规范里列出的公司节假日除外。使用简报要求的日期。如果那天不是工作日，或者该渠道当天已经有活动，就顺延到之后第一个该渠道没有活动的工作日。

## 排期

按简报里的活动名称和渠道排期；简报写明了所属版本的，同时关联该版本。
"""

DOCS = {  # 键: (docs/ 下的文件名, 正文)
    "metrics": ("指标定义.md", METRICS_DOC),
    "runbook": ("日活下跌处理手册.md", RUNBOOK_DOC),
    "experiments": ("实验规范.md", EXPERIMENTS_DOC),
    "taxonomy": ("反馈分类与分派.md", TAXONOMY_DOC),
    "triage": ("缺陷分诊指南.md", TRIAGE_DOC),
    "planning": ("迭代规划规范.md", PLANNING_DOC),
    "releases": ("发版流程.md", RELEASES_DOC),
    "style": ("发版说明写作规范.md", STYLE_DOC),
    "playbook": ("活动运营手册.md", PLAYBOOK_DOC),
}
