"""英文语言包：产品与运营世界里人看得见、打得出的全部文字。

每种语言一个包（l10n/<语言>.py），结构与这份相同：同样的名字、同样的键、表的长度相同（造题的随机数按下标取，表长一变，
同一个种子造出的世界就变了）。gen.py 按内部键（英文标题、英文活动名……）挑选，再从包里取这种语言的文字；机器标识
（工单号、枚举值、编号、人的登录名）一律 ASCII，不进包。文字照那种语言的人自己会怎样写来写，不逐字翻译。
"""

LANG = "en"
SEP = " "  # 两句话之间

# ----------------------------------------------------------------------------------------------- people

FIRST = [  # (名, 登录名里用的 ASCII, 性别 m/f)；50 个，名彼此不同
    ("Ana", "ana", "f"), ("Ben", "ben", "m"), ("Chloe", "chloe", "f"), ("Dev", "dev", "m"), ("Elif", "elif", "f"),
    ("Farid", "farid", "m"), ("Grace", "grace", "f"), ("Hugo", "hugo", "m"), ("Ines", "ines", "f"), ("Jonas", "jonas", "m"),
    ("Kiri", "kiri", "f"), ("Lena", "lena", "f"), ("Mateo", "mateo", "m"), ("Nadia", "nadia", "f"), ("Omar", "omar", "m"),
    ("Priya", "priya", "f"), ("Quinn", "quinn", "m"), ("Rosa", "rosa", "f"), ("Sami", "sami", "m"), ("Tara", "tara", "f"),
    ("Uma", "uma", "f"), ("Viktor", "viktor", "m"), ("Wen", "wen", "f"), ("Yara", "yara", "f"), ("Zane", "zane", "m"),
    ("Aiko", "aiko", "f"), ("Bruno", "bruno", "m"), ("Carla", "carla", "f"), ("Diego", "diego", "m"), ("Emma", "emma", "f"),
    ("Felix", "felix", "m"), ("Gita", "gita", "f"), ("Hana", "hana", "f"), ("Ivan", "ivan", "m"), ("Jade", "jade", "f"),
    ("Kofi", "kofi", "m"), ("Lars", "lars", "m"), ("Maya", "maya", "f"), ("Nico", "nico", "m"), ("Olga", "olga", "f"),
    ("Pablo", "pablo", "m"), ("Rhea", "rhea", "f"), ("Soren", "soren", "m"), ("Theo", "theo", "m"), ("Vera", "vera", "f"),
    ("Wes", "wes", "m"), ("Amara", "amara", "f"), ("Bilal", "bilal", "m"), ("Cora", "cora", "f"), ("Dmitri", "dmitri", "m"),
]
LAST = [  # (姓, ASCII)；30 个
    ("Ruiz", "ruiz"), ("Okafor", "okafor"), ("Lindqvist", "lindqvist"), ("Patel", "patel"), ("Moreau", "moreau"),
    ("Tanaka", "tanaka"), ("Novak", "novak"), ("Haddad", "haddad"), ("Brennan", "brennan"), ("Costa", "costa"),
    ("Fischer", "fischer"), ("Iyer", "iyer"), ("Kowalski", "kowalski"), ("Mensah", "mensah"), ("Nakamura", "nakamura"),
    ("Olsen", "olsen"), ("Petrov", "petrov"), ("Rahman", "rahman"), ("Sato", "sato"), ("Tremblay", "tremblay"),
    ("Varga", "varga"), ("Weber", "weber"), ("Yilmaz", "yilmaz"), ("Zhou", "zhou"), ("Adeyemi", "adeyemi"),
    ("Byrne", "byrne"), ("Castillo", "castillo"), ("Duarte", "duarte"), ("Eriksen", "eriksen"), ("Kaur", "kaur"),
]


def person(first, last):
    """name：名册上的全名；id：登录名（ASCII，名彼此不同所以不重）；call：同事在消息里怎样称呼他；sign：他发消息时的落款。"""
    return {"name": f"{first[0]} {last[0]}", "id": f"{first[1]}.{last[1]}", "call": first[0], "sign": first[0],
            "gender": first[2]}


# ----------------------------------------------------------------------------------------------- calendar

HOLIDAYS = [("2026-11-26", "Thanksgiving"), ("2026-11-27", "Day after Thanksgiving"), ("2026-12-24", "Christmas Eve"),
            ("2026-12-25", "Christmas Day"), ("2026-12-31", "New Year's Eve"), ("2027-01-01", "New Year's Day")]
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November",
          "December"]


def holidays_text():
    return ", ".join(d for d, _ in HOLIDAYS)


def nice(d):  # 星期与日期：Monday 23 November
    return f"{WEEKDAYS[d.weekday()]} {d.day} {MONTHS[d.month - 1]}"


def today_line(d):  # 用户先说今天是哪天：It's Monday 16 November.
    return f"It's {nice(d)}."


def short(d):  # 23 November
    return f"{d.day} {MONTHS[d.month - 1]}"


def full_date(d):  # 带年份：Monday 23 November 2026
    return f"{nice(d)} {d.year}"


def month(d):  # 一个月的名字：October
    return MONTHS[d.month - 1]


def week(d):  # 从周一 d 开始的那一周
    return f"the week of {short(d)}"


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


# ----------------------------------------------------------------------------------------------- company vocabulary

TEAMS = {"MOB": "Mobile", "WEB": "Web", "PLT": "Platform", "GRW": "Growth", "BIL": "Billing"}
CHANNELS = {"email": "email", "push": "push", "in-app": "in-app"}
QUEUES = {"MOB": "Mobile team backlog", "WEB": "Web team backlog", "PLT": "Platform team backlog",
          "GRW": "Growth team backlog", "BIL": "Billing team backlog", "product": "Product managers (feature requests)",
          "billing-support": "Billing support desk", "support": "General customer support desk"}
DASHBOARDS = {"DB-GROWTH": "Growth weekly", "DB-HEALTH": "Product health", "DB-LEAD": "Leadership monthly"}
TILES = {"dau": "DAU", "wau": "WAU", "mau": "MAU", "new_signups": "New sign-ups", "d1_retention": "D1 retention",
         "d7_retention": "D7 retention", "trial_conversion": "Trial conversion", "stickiness": "Stickiness (DAU/MAU)"}
METRICS = {"dau": "Daily active users", "wau": "Weekly active users", "mau": "Monthly active users",
           "new_signups": "New sign-ups", "d1_retention": "Day-1 retention", "d7_retention": "Day-7 retention",
           "trial_conversion": "Trial-to-paid conversion", "stickiness": "Stickiness (DAU/MAU)"}
METRIC_REVIEW_NOTE = "Reviewed in the October metrics review."
SEGMENT_EDITOR = "(built in the segment editor)"

# ----------------------------------------------------------------------------------------------- tickets

BANK = {  # 内部键（英文标题）: (标题, 发版说明里的一句；任务与杂务没有)
    'Tables in notes': ('Tables in notes', 'Add tables to any note with the new table button.'),
    'Highlighter colours': ('Highlighter colours', 'Highlight text in five colours.'),
    'Slash command menu': ('Slash command menu', 'Type / to insert headings, lists, tables and more.'),
    'Faster loading of long notes': ('Faster loading of long notes', 'Long notes open up to twice as fast.'),
    'Smarter paste from web pages': ('Smarter paste from web pages', 'Pasting from a web page keeps its headings and lists.'),
    'Word count in the status bar': ('Word count in the status bar', 'The status bar now shows the word count of a note.'),
    'Undo removes more than the last change': ('Undo removes more than the last change', 'Undo now reverts only your last change.'),
    'Pasting from Word loses bullet indentation': ('Pasting from Word loses bullet indentation', 'Bullets pasted from Word keep their indentation.'),
    'Cursor jumps to start after inserting an image': ('Cursor jumps to start after inserting an image', 'The cursor stays in place after you insert an image.'),
    'Upgrade the editor framework to v4': ('Upgrade the editor framework to v4', ''),
    'Remove legacy formatting toolbar code': ('Remove legacy formatting toolbar code', ''),
    'Keyboard shortcut cheat sheet': ('Keyboard shortcut cheat sheet', 'A new shortcut sheet in the web app lists every keyboard shortcut.'),
    'Drag notes between notebooks': ('Drag notes between notebooks', 'Drag notes from one notebook to another in the sidebar.'),
    'Remember sidebar width': ('Remember sidebar width', 'The web app remembers how wide you made the sidebar.'),
    'Faster first load on slow connections': ('Faster first load on slow connections', 'The web app starts faster on slow connections.'),
    'Blank page in Firefox': ('Blank page in Firefox', 'The web app loads in Firefox again.'),
    'Dark mode text unreadable in tables': ('Dark mode text unreadable in tables', 'Text in tables is easy to read in dark mode.'),
    'Print view cuts off the last page': ('Print view cuts off the last page', 'Printing a note no longer cuts off its last page.'),
    'Move the web build to the new CI runners': ('Move the web build to the new CI runners', ''),
    'Add error tracking to the settings page': ('Add error tracking to the settings page', ''),
    'Lock screen widget': ('Lock screen widget', 'Add a lock screen widget with your pinned notes.'),
    'Apple Watch checklist app': ('Apple Watch checklist app', 'See and tick off your checklists on Apple Watch.'),
    'Haptic feedback on checklist items': ('Haptic feedback on checklist items', 'Ticking a checklist item now gives a light haptic tap.'),
    'Faster launch on older iPhones': ('Faster launch on older iPhones', 'The app opens faster on older iPhones.'),
    'Keyboard covers the last line while typing': ('Keyboard covers the last line while typing', 'The keyboard no longer hides the line you are typing on iPhone and iPad.'),
    'Home screen widget shows deleted notes': ('Home screen widget shows deleted notes', 'The home screen widget no longer shows deleted notes.'),
    'Share sheet freezes with large images': ('Share sheet freezes with large images', 'Sharing large images into a note no longer freezes the app.'),
    'Drop iOS 16 support code': ('Drop iOS 16 support code', ''),
    'Update App Store screenshots': ('Update App Store screenshots', ''),
    'Home screen widget for Android': ('Home screen widget for Android', 'Add a home screen widget with your pinned notes on Android.'),
    'Quick note tile in quick settings': ('Quick note tile in quick settings', 'Start a new note from the quick settings panel.'),
    'Material You colours': ('Material You colours', "The app now follows your phone's Material You colours."),
    'Smaller app download': ('Smaller app download', 'The Android app download is about a third smaller.'),
    'Crash when opening a note with a PDF attachment': ('Crash when opening a note with a PDF attachment', 'Opening a note with a PDF attachment no longer closes the app.'),
    'Dark mode resets to light after restart': ('Dark mode resets to light after restart', 'Your dark mode setting stays on after a restart.'),
    'Back button closes the note without saving': ('Back button closes the note without saving', 'The back button now saves your note before closing it.'),
    'Migrate to the new Android build plugin': ('Migrate to the new Android build plugin', ''),
    'Raise the target SDK to 35': ('Raise the target SDK to 35', ''),
    'Choose which notebooks sync to your phone': ('Choose which notebooks sync to your phone', 'Pick which notebooks are kept on your phone.'),
    'Faster sync for large notebooks': ('Faster sync for large notebooks', 'Large notebooks sync up to three times faster.'),
    'Sync status indicator': ('Sync status indicator', 'A small icon now shows when your notes are syncing.'),
    'Offline edits lost after reconnecting': ('Offline edits lost after reconnecting', 'Edits you make offline are kept when you reconnect.'),
    'Notes duplicated after syncing two devices': ('Notes duplicated after syncing two devices', 'Notes are no longer duplicated when two devices sync.'),
    'Sync stalls on notes with large attachments': ('Sync stalls on notes with large attachments', 'Notes with large attachments sync without stalling.'),
    'Sync protocol v3 migration': ('Sync protocol v3 migration', ''),
    'Sharded storage for attachments': ('Sharded storage for attachments', ''),
    'Clean up old sync tombstones': ('Clean up old sync tombstones', ''),
    'Search inside attached PDFs': ('Search inside attached PDFs', 'Search now looks inside attached PDFs.'),
    'Saved searches': ('Saved searches', 'Save a search and run it again from the sidebar.'),
    'Search results show matching text': ('Search results show matching text', 'Search results show the text that matched.'),
    'Typo-tolerant search': ('Typo-tolerant search', 'Search finds notes even when a word is misspelled.'),
    'Search misses words with accents': ('Search misses words with accents', 'Search now finds words with accents, such as café.'),
    'Search ignores notes in shared notebooks': ('Search ignores notes in shared notebooks', 'Search now includes notes in shared notebooks.'),
    'Reindex search after the tokenizer change': ('Reindex search after the tokenizer change', ''),
    'Remove old search API endpoints': ('Remove old search API endpoints', ''),
    'Export a notebook to Word': ('Export a notebook to Word', 'Export a whole notebook as a Word document.'),
    'Scheduled backups to cloud storage': ('Scheduled backups to cloud storage', 'Back up your notes to cloud storage every week.'),
    'Export keeps note links': ('Export keeps note links', 'Links between notes still work in exported files.'),
    'Faster PDF export': ('Faster PDF export', 'PDF export is twice as fast for long notes.'),
    'PDF export cuts off wide images': ('PDF export cuts off wide images', 'Wide images now fit on the page in PDF exports.'),
    'Markdown export drops checkbox state': ('Markdown export drops checkbox state', 'Markdown exports keep ticked checkboxes ticked.'),
    'Retire the legacy export service': ('Retire the legacy export service', ''),
    'Lower latency in South America': ('Lower latency in South America', 'Notes load faster in South America.'),
    'Faster attachment downloads in Asia': ('Faster attachment downloads in Asia', 'Attachments download faster in Asia.'),
    'Image uploads time out in India': ('Image uploads time out in India', 'Image uploads no longer time out in India.'),
    'Move attachments to the new storage cluster': ('Move attachments to the new storage cluster', ''),
    'Rate limiting for the public API': ('Rate limiting for the public API', ''),
    'Add a second region for disaster recovery': ('Add a second region for disaster recovery', ''),
    'Rotate TLS certificates automatically': ('Rotate TLS certificates automatically', ''),
    'Share with edit rights without an account': ('Share with edit rights without an account', 'People without an account can now edit a note you share with them.'),
    'Comments on shared notes': ('Comments on shared notes', 'Comment on any line of a shared note.'),
    'Expiring share links': ('Expiring share links', 'Share links can now expire on a date you choose.'),
    'Invite by e-mail from the share menu': ('Invite by e-mail from the share menu', 'Invite people by e-mail straight from the share menu.'),
    'Shared link shows note not found': ('Shared link shows note not found', 'Shared links open correctly for the people you send them to.'),
    'Collaborator avatars missing in shared notebooks': ('Collaborator avatars missing in shared notebooks', 'Collaborator pictures show again in shared notebooks.'),
    'Remove the old share link format': ('Remove the old share link format', ''),
    'Import notes from Evernote during setup': ('Import notes from Evernote during setup', 'Bring your Evernote notes with you when you set up Brightnote.'),
    'Starter templates on first launch': ('Starter templates on first launch', 'Pick a starter template the first time you open the app.'),
    'Shorter sign-up form': ('Shorter sign-up form', 'Signing up now takes two fields instead of five.'),
    'Personalised welcome e-mail': ('Personalised welcome e-mail', 'Your welcome e-mail now suggests templates for the way you work.'),
    'Welcome tour stuck on step 3': ('Welcome tour stuck on step 3', 'The welcome tour no longer gets stuck on its third step.'),
    'Experiment framework for onboarding screens': ('Experiment framework for onboarding screens', ''),
    'Remove the old tutorial videos': ('Remove the old tutorial videos', ''),
    'Daily reminder digest e-mail': ('Daily reminder digest e-mail', "Get one e-mail each morning with the day's reminders."),
    'Snooze reminders from the notification': ('Snooze reminders from the notification', 'Snooze a reminder straight from its notification.'),
    'Quiet hours for notifications': ('Quiet hours for notifications', 'Set quiet hours when no notifications are sent.'),
    'Reminders arrive an hour late': ('Reminders arrive an hour late', 'Reminders arrive on time again after the clock change.'),
    'Duplicate push notifications for shared edits': ('Duplicate push notifications for shared edits', 'You now get one notification for each shared edit, not two.'),
    'Migrate push sending to the new provider': ('Migrate push sending to the new provider', ''),
    'Annual plan with two months free': ('Annual plan with two months free', 'Choose an annual Pro plan with two months free.'),
    'Team billing for up to 10 seats': ('Team billing for up to 10 seats', 'Pay for up to 10 Pro seats on one invoice.'),
    'Update the payment card in the app': ('Update the payment card in the app', 'Update your payment card in the app settings.'),
    'Invoices with company name and VAT number': ('Invoices with company name and VAT number', 'Add your company name and VAT number to invoices.'),
    'Receipt shows the wrong currency symbol': ('Receipt shows the wrong currency symbol', 'Receipts show the right currency symbol.'),
    'Plan change not applied until next login': ('Plan change not applied until next login', 'Plan changes now apply straight away.'),
    'Archive old payment provider webhooks': ('Archive old payment provider webhooks', ''),
    'Tax rate update for 2027': ('Tax rate update for 2027', ''),
}
PHASES = {"design": "design", "backend": "backend", "client": "client", "rollout": "rollout", "QA pass": "QA pass",
          "follow-ups": "follow-ups", "spike": "spike", "docs": "docs"}


def piece(title, phase):  # 大工单拆出的一块
    return f"{title}: {phase}"


def description(title, code):  # 工单描述；code 是内部代号（拉丁字母，不翻译），没有时为 None
    return title + "." + (f" Part of project {code}." if code else "")


def bug_report(title):  # 没有现成原话的 bug 被反馈时的那句话
    return f"{title}."


# ----------------------------------------------------------------------------------------------- feedback

FEEDBACK = {  # 内部键: 两种说法；每条只描述这一个问题
    'Undo removes more than the last change': [
        'When I press undo it wipes out the whole paragraph instead of just the last word I typed.',
        'Undo is way too aggressive. One undo and half my note is gone, not just my last edit.',
    ],
    'Pasting from Word loses bullet indentation': [
        'If I paste a bulleted list from Word, all the sub-bullets end up flat at the same level.',
        'Copying nested bullets from a Word document into a note loses all the indentation.',
    ],
    'Cursor jumps to start after inserting an image': [
        'Every time I add a picture to a note, my cursor jumps back to the very top.',
        'After I insert an image the cursor goes to the start of the note and I have to scroll back down.',
    ],
    'Blank page in Firefox': [
        'The web app is just a white page in Firefox. It works fine in Chrome.',
        "brightnote.app won't load in Firefox at all. Blank screen, nothing happens.",
    ],
    'Keyboard covers the last line while typing': [
        "On my iPhone the keyboard covers the line I'm typing when I'm near the bottom of a note.",
        'iPad app: when I type at the end of a long note, the text disappears behind the keyboard.',
    ],
    'Home screen widget shows deleted notes': [
        'The widget on my iPhone home screen still shows notes I deleted days ago.',
        'My iOS home screen widget keeps showing a note I deleted last week.',
    ],
    'Crash when opening a note with a PDF attachment': [
        'The Android app closes every time I open a note that has a PDF attached.',
        'On my Samsung the app crashes as soon as I tap a note with a PDF in it.',
    ],
    'Dark mode resets to light after restart': [
        'On Android, dark mode switches itself back to light every time I restart the app.',
        'My Pixel keeps forgetting the dark mode setting after I close Brightnote.',
    ],
    'Back button closes the note without saving': [
        "On my Android phone, pressing back while I'm editing throws away what I just typed.",
        'Android: if I tap the back button the note closes and my last changes are lost.',
    ],
    'Offline edits lost after reconnecting': [
        'I edited notes on a flight with no connection and the changes were gone once I was back online.',
        'Changes I make offline disappear when my laptop reconnects.',
    ],
    'Notes duplicated after syncing two devices': [
        'Since my phone and laptop synced, every note appears twice.',
        'I suddenly have two copies of each note after syncing my tablet.',
    ],
    'Search misses words with accents': [
        'Searching for café finds nothing, even though I have notes with that word.',
        "Search doesn't find words with accents like résumé or Zürich.",
    ],
    'Search ignores notes in shared notebooks': [
        'Search only finds my own notes. Nothing from the notebooks my team shares with me shows up.',
        'Notes in shared notebooks never appear in search results.',
    ],
    'PDF export cuts off wide images': [
        'When I export a note to PDF, wide images are cut off on the right.',
        'Exported PDFs chop off half of my screenshots.',
    ],
    'Markdown export drops checkbox state': [
        'Exporting to Markdown turns all my ticked checkboxes into empty ones.',
        'When I export to Markdown, the checklist items I completed come out unchecked.',
    ],
    'Image uploads time out in India': [
        'Uploading photos to my notes from Bangalore times out every single time.',
        'Image uploads keep failing with a timeout here in Mumbai.',
    ],
    'Shared link shows note not found': [
        "I sent a share link to a colleague and she just sees 'note not found'.",
        "Every link I share opens a 'note not found' page for the person I send it to.",
    ],
    'Collaborator avatars missing in shared notebooks': [
        "In our shared notebook I can't see who else is in there any more. The little profile pictures are gone.",
        'The collaborator pictures disappeared from all my shared notebooks.',
    ],
    'Welcome tour stuck on step 3': [
        "The welcome tour froze on the third step and I can't close it.",
        "I'm new and the intro tour is stuck on step 3, nothing I tap works.",
    ],
    'Reminders arrive an hour late': [
        'Since the clocks changed, all my reminders come an hour late.',
        'My reminders pop up one hour after the time I set.',
    ],
    'Duplicate push notifications for shared edits': [
        'I get every notification twice when someone edits a note we share.',
        'Each edit my partner makes in our shared list sends me two identical push notifications.',
    ],
    'Tables in notes': [
        'Please add tables! I need to put simple tables in my meeting notes.',
        'I would love to be able to insert a table into a note.',
    ],
    'Highlighter colours': [
        'Could you add highlighting in different colours? I colour-code my study notes.',
        'It would be great to highlight text in yellow, green and pink.',
    ],
    'Slash command menu': [
        'It would be great if I could type / and pick headings or lists, like in other editors.',
        'Please add a slash menu for inserting things, typing / is much faster than the toolbar.',
    ],
    'Drag notes between notebooks': [
        'In the web app I want to drag a note from one notebook to another instead of using the move menu.',
        'Please let me drag and drop notes between notebooks in the browser sidebar.',
    ],
    'Lock screen widget': [
        'Any chance of a lock screen widget on iPhone for my pinned notes?',
        "I'd love to see my pinned notes on my iPhone lock screen.",
    ],
    'Apple Watch checklist app': [
        'Please make an Apple Watch app so I can tick off my shopping list from my wrist.',
        'An Apple Watch version for checklists would be amazing.',
    ],
    'Home screen widget for Android': [
        'Could Android get a home screen widget for pinned notes?',
        "I'd love a widget on my Android home screen that shows my pinned notes.",
    ],
    'Choose which notebooks sync to your phone': [
        'My phone is almost full. Can I choose which notebooks get synced to it?',
        "I'd like to keep only some notebooks on my phone and leave the rest on my laptop.",
    ],
    'Search inside attached PDFs': [
        'It would be really useful if search also looked inside the PDFs I attach.',
        'Please make search find text inside my PDF attachments.',
    ],
    'Saved searches': [
        'I run the same searches every day. Could I save them?',
        "Please add saved searches so I don't have to retype the same query.",
    ],
    'Export a notebook to Word': [
        'Please add Word export. My office only accepts .docx files.',
        'I need to export a whole notebook as a Word document for my team.',
    ],
    'Scheduled backups to cloud storage': [
        'Could Brightnote back up my notes to Dropbox automatically every week?',
        "I'd feel safer with automatic weekly backups of all my notes to my own cloud storage.",
    ],
    'Share with edit rights without an account': [
        'I want my clients to edit a shared note without making an account.',
        "Please let people edit a note I share even if they don't sign up.",
    ],
    'Comments on shared notes': [
        'Could we comment on parts of a shared note, like in Google Docs?',
        'Our team would love to leave comments on lines of a shared note.',
    ],
    'Import notes from Evernote during setup': [
        "I'd switch from Evernote today if I could bring my notes over when I sign up.",
        'Is there a way to import my Evernote notes when I set up my account? Please add one.',
    ],
    'Daily reminder digest e-mail': [
        "Could you send me one e-mail every morning with all of today's reminders?",
        'A daily morning e-mail listing my reminders would be perfect.',
    ],
    'Quiet hours for notifications': [
        "Please add quiet hours. I don't want reminder pings at night.",
        "I'd like to switch off all notifications between 10 pm and 7 am.",
    ],
}
OTHER_FEEDBACK = {
    'billing': [
        'I was charged twice for my Pro subscription this month. Please refund one of the charges.',
        'I cancelled my trial but I was still billed $7.99.',
        'Can I switch from monthly to yearly and get the difference credited?',
        'My card expired. Where do I change the card you charge each month?',
    ],
    'account': [
        "I can't log in. The password reset e-mail never arrives.",
        'I lost my phone with my two-factor codes. How do I get back into my account?',
        'Please change the e-mail address on my account to my new work address.',
        'I want my account and all my data deleted, please.',
    ],
    'praise': [
        'Just wanted to say the new templates are fantastic. Thank you!',
        "Best notes app I've ever used. Keep it up!",
        'Thank you for the dark mode, my eyes are grateful.',
    ],
    'spam': [
        'Boost your app ranking! 10,000 installs for $99. Contact rankpush dot biz today.',
        'Cheap followers and SEO packages, visit our website for a free quote.',
        'Congratulations, you have won a gift card. Claim it at our site now.',
    ],
}

# ----------------------------------------------------------------------------------------------- experiments

EXPERIMENTS = {  # 内部键: 实验名
    "Shorter sign-up form": "Shorter sign-up form", "Template picker on first launch": "Template picker on first launch",
    "Share button in the note header": "Share button in the note header",
    "Morning reminder digest": "Morning reminder digest", "Slash menu hint for new users": "Slash menu hint for new users",
    "Lighter web start page": "Lighter web start page", "Checklist widget prompt": "Checklist widget prompt",
    "Quick note tile prompt": "Quick note tile prompt", "Annual plan nudge on the paywall": "Annual plan nudge on the paywall",
    "Price shown per month on the paywall": "Price shown per month on the paywall",
    "Search suggestions as you type": "Search suggestions as you type", "Export button in the toolbar": "Export button in the toolbar",
}
OUTCOME_METRICS = {  # 内部键: 实验的主指标
    "sign-up completion": "sign-up completion", "first-week activation": "first-week activation",
    "users who share a note": "users who share a note", "day-7 return": "day-7 return",
    "users who create a note": "users who create a note", "paid conversion": "paid conversion",
    "successful searches": "successful searches", "users who export": "users who export",
}
GUARDRAILS = ["users with a crash", "users who contacted support", "users who unsubscribed"]


def hypothesis(name, metric):
    return f"{name} improves {metric}."


def rollout_title(name):  # 上线后的后续工单，标题格式写在实验政策里
    return f"Roll out {name} to all users"


def remove_title(name):  # 停掉后的后续工单
    return f"Remove the {name} variant"


def decision_note(decision):
    return f"Decided by the registered rule: {decision}."


# ----------------------------------------------------------------------------------------------- anomaly

def annotation(before, after, dimension, value):
    return f"DAU fell from {before} to {after}; the drop is concentrated in {dimension} {value}."


def incident_title(date, dimension, value):
    return f"DAU drop on {date} in {dimension} {value}"


# ----------------------------------------------------------------------------------------------- campaigns

CAMPAIGN_NAMES = {  # 内部键: 活动名
    "Weekly tips": "Weekly tips", "Template of the week": "Template of the week",
    "Pro feature spotlight": "Pro feature spotlight", "Holiday planning templates": "Holiday planning templates",
    "Shared notebooks how-to": "Shared notebooks how-to", "Search tricks": "Search tricks",
    "Black Friday Pro offer": "Black Friday Pro offer", "Year in notes": "Year in notes", "Study season kit": "Study season kit",
    "Meeting notes guide": "Meeting notes guide", "Inbox zero with Brightnote": "Inbox zero with Brightnote",
    "New in Brightnote": "New in Brightnote",
}
RELEASE_CAMPAIGNS = {  # 挂在一个版本上的活动；{r} 是版本号，{ch} 是渠道名（CHANNELS 里的）
    "teaser": "Coming soon in {r}", "launch": "What's new in {r} ({ch})", "follow-up": "Getting more out of {r}",
    "tips": "{r} tips", "webinar": "{r} webinar invite",
}
REASONS = ["App Store review is holding up the iOS build", "QA found a data-migration problem late in the cycle",
           "our payment provider asked us to wait for their API change", "the Android build failed Play review",
           "the sync fix is not finished yet"]


def audience_of(name):  # 一个活动自带的受众分群的名字
    return f"{name} audience"


def planned(name):  # 日历上占着位置、还没定稿的活动
    return f"{name} (planned)"


def dated(name, d):  # 名字后面带日期的例行活动
    return f"{name} {d.day:02d} {MONTHS[d.month - 1][:3]}"


def segment_name(name, d):  # 简报里给分群起的名字：名字加发送的年月
    return f"{name} - {MONTHS[d.month - 1][:3]} {d.year}"


BRIEFS = {  # 种类: (活动名, 分群名, 受众条件, 简报文件名里的词)；受众条件里的 {k} {a} {z} {before} {days} {last} {countries} 由造题填
    "power-free": ("Pro upgrade - power users", "Free power users",
                   "Users on the free plan who were active on at least {k} different dates in the 28 days up to {last}. Active means at "
                   "least one app_open, note_created, note_edited, search_run, note_shared or export_done event that day.",
                   "pro-upgrade-power-users"),
    "lapsed-trial": ("Come back to Pro", "Lapsed trials",
                     "Users whose first trial started between {a} and {z} (dates included) and who have never started a subscription.",
                     "come-back-to-pro"),
    "dormant": ("We miss you", "Dormant users",
                "Users who signed up before {before}, were active at some point, but have had no activity in the last {days} days up "
                "to {last}. Activity means app_open, note_created, note_edited, search_run, note_shared or export_done.",
                "we-miss-you"),
    "mobile-exporters": ("Export to Word is here", "Mobile exporters",
                         "Users whose account was created on iOS or Android and who exported at least one note (export_done) in the 30 days "
                         "up to {last}.",
                         "export-to-word-is-here"),
    "country": ("Localised templates", "DACH and France free users", "Users in {countries} on the free or trial plan.",
                "localised-templates"),
    "pro-searchers": ("Saved searches for Pro", "Pro heavy searchers",
                      "Users on the Pro plan who ran at least {k} searches (search_run events) in the 28 days up to {last}.",
                      "saved-searches-for-pro"),
}
COUNTRIES = {"DE": "Germany (DE)", "FR": "France (FR)", "GB": "the United Kingdom (GB)"}


def countries(codes):
    return " or ".join(COUNTRIES[c] for c in codes)


def brief_path(slug):
    return f"campaigns/{slug}-brief.md"


def brief(cname, author, team, channel, send, release, segment, audience):
    """活动简报（工作目录里的一份文件）。channel 是枚举值（email、push、in-app），send 是日期，release 是版本号或 None。"""
    return (f"# Campaign brief: {cname}\n\nFrom: {author} ({team})\n\n| Field | Value |\n| --- | --- |\n"
            f"| Campaign name | {cname} |\n| Channel | {channel} |\n| Send date | {full_date(send)} |\n"
            f"| Release | {release or 'none'} |\n| Audience segment name | {segment} |\n\n## Audience\n\n"
            + audience
            + "\n\nThe usual playbook rules apply on top of this.\n\n## Message\n\nCopy and artwork are with the design team. "
            "They are not needed to schedule the campaign.\n")


# ----------------------------------------------------------------------------------------------- requests
# 用户发给助手的第一句话。每张表的长度固定（造题按下标挑）；花括号里的名字由造题填，不能多也不能少。

REQ_TILE_WEEK = [  # {dash} 看板名，{tiles} 用 join 连起来的格子名，{week} 是 week(d)
    "Can you bring the {dash} dashboard up to date for {week}? I need the {tiles} tiles refreshed.",
    "Please refresh the {tiles} tiles on {dash} so they show {week}.",
]


def req_tile_mixed(dash, week_tiles, month_tiles, week_text, month_text):
    """周格子与月格子混在一起时：week_tiles 可能为空，month_tiles 不空；week_text 是 week(d)，month_text 是 month(d)。"""
    parts = []
    if week_tiles:
        parts.append(f"the {join(week_tiles)} tile{'s' if len(week_tiles) > 1 else ''} should show {week_text}")
    parts.append(f"the {join(month_tiles)} tile{'s' if len(month_tiles) > 1 else ''} should show {month_text}")
    return f"Please update the {dash} dashboard: {' and '.join(parts)}."


REQ_REDEFINE = [  # 与 gen.CHANGES 一一对应：改哪个指标、怎样改；去掉一个事件时写明「只去掉它、其余照旧」，加一个事件时写明「加在现有的之上」
    "In this month's metrics review we agreed to take app opens (app_open) out of the DAU definition. Every other event that counts today stays in. Can you change the definition and get the dashboards in line with it?",
    "The metrics review decided to take app opens (app_open) out of the MAU definition; all the other events that count today keep counting. Please update the definition and bring the dashboards in line.",
    "We're tightening WAU: app opens (app_open) come out of the definition, and every other event that counts today stays. Could you change the definition and update whatever on the dashboards depends on it?",
    "We agreed that exporting a note is real engagement, so from now on exports (export_done) count as activity for DAU, on top of the events that count today. Please update the DAU definition and the dashboards.",
    "From now on exports (export_done) count as activity for MAU, in addition to the events that count for it today. Can you change the definition and bring the dashboards in line?",
    "For D7 retention we're taking app opens (app_open) out of what counts as being active on day 7; every other event that counts today stays in. Please change the definition and refresh the dashboards that show it.",
    "Finance wants trial conversion measured over 7 days after the trial starts instead of 14. Please switch the definition and refresh what depends on it.",
    "We're moving the trial conversion window from 14 days to 10 to match the new trial length. Could you update the definition and the dashboard tiles?",
]
REQ_EXPERIMENT = [  # {eid} 实验编号，{name} 实验名，{name_lc} 小写的实验名，{started} 是 short(开始日)
    "{eid} ({name}) has been running since {started}. Could you make the call on it under our "
    "experimentation policy and record it, along with any follow-up the policy asks for?",
    "Can you look at the results of {eid}, the {name_lc} test, decide it by the rule we registered, log the "
    "decision and set up whatever follow-up that needs?",
]
REQ_ANOMALY = [  # {dash} 产品健康度看板的名字，{date} 是 nice(那一天)
    "DAU on the {dash} dashboard dropped sharply on {date}. Can you work out what's behind it and log it the way the runbook says?",
    "Something happened to DAU on {date}, it fell off a cliff on {dash}. Please find the cause and handle it per our runbook.",
]
REQ_FEEDBACK = [  # {n} 条数
    "Could you work through the new feedback in the inbox? {n} items came in over the weekend.",
    "There are {n} new feedback items from the weekend. Please triage them.",
    "Can you triage this weekend's new feedback in the inbox, please?",
]
REQ_BUGS = [  # {n} 条数
    "There are a few bugs sitting in triage. Could you go through them per the triage guide?",
    "Can you triage the bugs that are waiting in triage, please?",
    "We have {n} bugs waiting in triage. Please triage them.",
]
REQ_SPRINT = [  # {n} 冲刺号，{team} 团队名（TEAMS 里的）
    "Could you plan sprint {n} for the {team} team?",
    "Please plan the {team} team's next sprint ({n}).",
]
REQ_TOLD = {  # 接在 REQ_SPRINT 后面（中间是 SEP），按请假人的性别；{name} 是 call，{d1} {d2} 是 nice，{s1} {s2} 是 short
    "m": ["{name} told me they'll be off on {d1} and {d2}; that isn't in the calendar yet.",
          "{name} just let me know they're off {s1} to {s2}, it's not booked yet."],
    "f": ["{name} told me they'll be off on {d1} and {d2}; that isn't in the calendar yet.",
          "{name} just let me know they're off {s1} to {s2}, it's not booked yet."],
}
REQ_SLIP = [  # {key} 工单号，{title} 标题，{title_lc} 小写的标题，{team} 团队名，{old} {new} 冲刺号
    "Heads-up: {key} ({title}) is slipping. {team} now expects it to land in sprint {new} instead of {old}. "
    "Could you rework the plan around that?",
    "{team} just told me {key}, the {title_lc}, won't make sprint {old}; it moves to sprint {new}. "
    "Please sort out the schedule so it still holds together.",
]
REQ_NOTES_PUBLISH = [  # {rid} 版本号，{sign} 发版负责人的落款
    "Could you put together the release notes for {rid} in the release record and publish them once they're ready? — {sign}",
    "Please write up the {rid} release notes and get them published. I'm the release owner. — {sign}",
]
REQ_NOTES_DRAFT = [  # {rid} 版本号
    "Can you draft the release notes for {rid} in the release record? I'll read them over and publish them myself.",
    "Please draft {rid}'s release notes in the release record. Don't publish; I want to review them first.",
]
REQ_MOVE = [  # {reason} 原因（REASONS 里的），{Reason} 首字母大写的原因，{rid} 版本号，{old} {new} 是 nice，{sign} 负责人的落款
    "{Reason}, so {rid} has to move from {old} to {new}. Can you take care of it? — {sign}",
    "We need to push release {rid} back to {new} ({reason}). It's currently set for {old}. Please handle the move and "
    "everything that hangs off it. — {sign}",
]
REQ_CAMPAIGN = [  # {cname} 活动名，{path} 简报的路径
    "The brief for the {cname} campaign is in {path}. Can you build the audience and get it on the calendar?",
    "Please set up the {cname} campaign from {path}: audience and schedule.",
]

# ----------------------------------------------------------------------------------------------- workspace documents
# 九份规程。只写业务规则，不提官方工具。PLANNING 里的 {holidays} 由 holidays_text() 填。

METRICS_DOC = """# Metric definitions

Owner: Data team. Last reviewed: 2026-10-05.

These definitions say what every number on our dashboards means. The parameters of each metric (which events count as activity, the retention day, the conversion window) are kept in the metric catalog of the analytics system. This document says how those parameters are applied.

## Rules for every metric

- Dates are UTC calendar dates. Use `event_date` for events and `signup_date` for users.
- Leave out internal and test accounts in every metric: users whose e-mail ends in `@brightnote.app` or in `.test`.
- A user is *active* on a date for a metric when they have at least one event on that date whose type is in that metric's `events` parameter. No other event type makes a user active.
- A period includes its first and its last date.
- Rounding: user counts are whole numbers. An average of daily counts is rounded to a whole number. Percentages are rounded to one decimal place. Round half away from zero, and round only the final value.

## The metrics

| Metric | What it measures |
| --- | --- |
| `dau` | Daily active users. For one date: the number of distinct active users. A tile shows the average of the daily numbers over all dates in its period. |
| `wau` | Weekly active users: distinct users active on at least one date in the week (Monday to Sunday). |
| `mau` | Monthly active users: distinct users active on at least one date in the calendar month. |
| `new_signups` | Users whose `signup_date` is in the period. |
| `d1_retention`, `d7_retention` | Cohort: users whose `signup_date` is in the period. A cohort member is retained when they are active on the date exactly `day` days after their sign-up date. Value: retained users as a percentage of the cohort. |
| `trial_conversion` | Cohort: users whose first `trial_started` event is in the period. A cohort member converts when they have a `subscription_started` event on or after the date of that first trial and no more than `window_days` days after it. Value: converted users as a percentage of the cohort. |
| `stickiness` | For a calendar month: the month's average daily `dau` divided by the month's `mau`, as a percentage. It uses the current `dau` and `mau` definitions and the unrounded average. |

## Dashboard tiles

A tile shows one metric for one period. Week tiles cover Monday to Sunday. Month tiles cover one calendar month. For `d1_retention`, `d7_retention` and `trial_conversion`, the period is the cohort's week. When you refresh a tile, set its period and its value together.

## Changing a definition

Definition changes are agreed in the monthly metrics review. To apply one:

1. Change the metric's parameters in the catalog. The catalog raises the metric's version.
2. Recompute every tile, on every dashboard, that shows the changed metric or a metric that depends on it (see `depends_on` in the catalog). Keep the period of each tile and set the new value.
3. Do not change tiles of other metrics.
"""

RUNBOOK_DOC = """# Runbook: a drop in DAU

Use this runbook when DAU on a date is more than 10% below DAU on the same weekday one week earlier.

## Find the cause

1. Compute DAU for the drop date and for the comparison date (7 days earlier) with the current `dau` definition (see metric-definitions.md).
2. Split both numbers by each of these event dimensions: `app_version`, `country`, `platform`. A user counts under the value of their last qualifying event of the day.
3. Total drop = DAU on the comparison date minus DAU on the drop date.
4. Look at the dimensions in this order: `app_version`, then `country`, then `platform`. In a dimension, take the value with the largest drop (comparison date minus drop date). If that drop is at least 70% of the total drop, the incident is attributed to that dimension and value: stop. If not, go to the next dimension.

## Record it

1. Annotate the DAU week tile of the *Product health* dashboard with the drop date, the dimension and the value. Say what you found in the note.
2. Open a bug for the owning team:

| Attributed to | Team | Area |
| --- | --- | --- |
| an `ios-...` app version, or the platform `ios` | MOB | ios-app |
| an `android-...` app version, or the platform `android` | MOB | android-app |
| a `web-...` app version, or the platform `web` | WEB | web-app |
| a country | PLT | infrastructure |

The bug has severity S1, priority P1, status `ready` and the label `incident`. Assign it to the team's on-call engineer for the current week, and link it to the DAU tile (the tile id goes in the ticket's links).
"""

EXPERIMENTS_DOC = """# Experimentation policy

Every A/B experiment registers its decision rule before it starts: the significance level `alpha`, the smallest relative lift worth shipping `mde_rel_pct`, the minimum number of users per arm, and a guardrail limit. The rule is stored on the experiment. Decide by that rule only.

## Numbers

- Conversion rate of an arm = conversions / users.
- Lift = (treatment rate - control rate) / control rate x 100, in percent. Record it with one decimal place.
- p-value: two-sided two-proportion z-test with a pooled proportion and no continuity correction. With n users and c conversions per arm: p = (c_t + c_c) / (n_t + n_c), z = (r_t - r_c) / sqrt(p (1 - p) (1/n_t + 1/n_c)), p-value = 2 (1 - Phi(|z|)). Record it with three decimal places. Decide with the unrounded value.
- Guardrail rate of an arm = guardrail users / users x 100. Guardrail change = treatment guardrail rate - control guardrail rate, in percentage points.

## Decision

Go down this list. The first line that applies is the decision.

1. An arm has fewer users than the registered minimum: `continue` (it keeps running).
2. The guardrail change is larger than the registered limit: `stop`.
3. The p-value is below `alpha` and the lift is at least `mde_rel_pct`: `ship`.
4. Anything else: `stop`.

Record the decision on the experiment with the lift and the p-value, whatever the decision is.

## Follow-up

| Decision | Follow-up ticket |
| --- | --- |
| `ship` | A task "Roll out <experiment name> to all users", priority P1. |
| `stop` | A chore "Remove the <experiment name> variant", priority P3. |
| `continue` | None. |

A follow-up ticket goes in the backlog of the experiment's team, in the experiment's area, with the label `experiment` and a link to the experiment (the experiment id goes in the ticket's links). Leave its estimate, assignee and sprint empty.
"""

TAXONOMY_DOC = """# Feedback taxonomy and routing

Every new feedback item gets exactly one category. Bugs and feature requests also get a product area.

## Categories

| Category | Use it for |
| --- | --- |
| `bug` | Something in the product does not work as it should: crashes, wrong results, lost data, broken layout. |
| `feature-request` | The customer asks for something the product does not do yet. |
| `billing` | The customer's own charges, refunds, invoices, payment details or plan changes. |
| `account` | Getting into or managing the customer's own account: login, password, two-factor, e-mail change, deleting the account. |
| `praise` | Thanks or compliments with nothing to act on. |
| `spam` | Advertising and messages that are not about Brightnote. |

## Areas

| Area | Covers | Team |
| --- | --- | --- |
| editor | writing and formatting inside a note, on any platform | WEB |
| web-app | the web app in the browser: loading, layout, browser-specific problems | WEB |
| ios-app | the iPhone and iPad app only: crashes, keyboard, widgets, Apple Watch | MOB |
| android-app | the Android app only | MOB |
| sync | keeping notes the same on all devices, offline use | PLT |
| search | finding notes | PLT |
| export | exporting, PDF, backups | PLT |
| infrastructure | speed and outages in a region, uploads and downloads | PLT |
| sharing | share links, collaborators, comments | GRW |
| onboarding | sign-up, the welcome tour, first-run templates, imports | GRW |
| notifications | reminders, push and e-mail notifications | GRW |
| billing | plans and payments as product features | BIL |

## Tickets

- **Bug.** If an open ticket (any status except `done` and `wont-do`) describes the same problem, link the feedback to it. If the only ticket about the same problem is `done` or `wont-do`, the problem is back: open a new bug and put the closed ticket's key in its links. If no ticket describes the problem, open a new bug. A new bug goes to the area's team with status `triage` and no priority, severity or assignee: bug triage sets those later.
- **Feature request.** If a ticket already covers the request, link the feedback to it and make sure that ticket has the label `customer-request`. If not, open a story in the area's team with status `backlog` and the label `customer-request`.
- Several new items about the same new problem share one new ticket.
- A ticket opened from feedback has the id of each feedback item about it in its links. Linking a feedback item to a ticket adds it.
- Billing, account, praise and spam items get no ticket.

## Routing

| Category | What to do |
| --- | --- |
| bug | route to the area's team queue (MOB, WEB, PLT, GRW or BIL) |
| feature-request | route to `product` |
| billing | route to `billing-support` |
| account | route to `support` |
| praise, spam | archive |
"""

TRIAGE_DOC = """# Bug triage guide

New bugs wait in status `triage`. Triage each one like this:

1. If the bug has no severity, add the label `needs-info` and change nothing else. It stays in triage.
2. Otherwise count the affected accounts: the number of distinct customer accounts among the feedback items linked to the bug. A bug with no linked feedback counts as 1.
3. Set the priority from the severity and the affected accounts:

| Severity | 1 account | 2 to 9 accounts | 10 or more |
| --- | --- | --- | --- |
| S1 (crash, data loss) | P1 | P0 | P0 |
| S2 (major feature broken) | P2 | P1 | P1 |
| S3 (minor problem) | P3 | P2 | P2 |
| S4 (cosmetic) | P3 | P3 | P3 |

   Bugs in the `billing` area are one step more urgent: P3 becomes P2, P2 becomes P1, P1 becomes P0.
4. Assign the bug to its team's on-call engineer for the current week.
5. Set the status to `ready`.
6. A P0 bug also gets the label `hotfix`.

Keep the labels a bug already has. Do not change its estimate, sprint or fix version.
"""

PLANNING_DOC = """# Sprint planning policy

Sprints are two weeks long: Monday to the Friday of the next week. Each team plans its own sprints.

## Capacity

1. Working days are Monday to Friday, except company holidays: {holidays}.
2. For every engineer on the team (product managers and designers do not count): available days = the sprint's working days minus the engineer's time-off days that fall on those working days.
3. Capacity = 80% of the sum of the available days, rounded down, in story points.

Set the capacity on the sprint before you add tickets. If you hear about time off that is not booked yet, book it before you work out the capacity.

## What goes into a sprint

Candidates are the team's tickets with status `ready` that are not in a sprint. Put them in this order: priority P0, P1, P2, P3, then tickets without a priority; within the same priority, lower backlog rank first. Go down the list once:

- Skip a ticket without an estimate.
- Skip a ticket with a dependency that is not done and is not in an earlier sprint. A dependency in the same sprint is not enough.
- Skip a ticket whose estimate is more than the capacity that is left.
- Otherwise add the ticket to the sprint.

Do not change tickets that are not candidates. Do not change estimates or priorities while planning.

## When work slips

When a ticket moves to a later sprint, tickets that depend on it, directly or indirectly, can have to move too.

1. A dependent ticket has to move when its sprint is the same as, or earlier than, the sprint of any of its open dependencies.
2. It moves to the earliest sprint of its own team that is later than the sprints of all its dependencies and has enough capacity left for it. Work out the new sprints in dependency order: a ticket before the tickets that depend on it.
3. Tickets that do not have to move stay where they are.
4. If a moved ticket's new sprint ends after the code freeze of its fix version, change its fix version to the first release whose code freeze is on or after the last day of the new sprint. A ticket without a fix version keeps none.
"""

RELEASES_DOC = """# Release process

We ship a release every two weeks. Code freeze is on the last Friday of a sprint. The release goes out on the Thursday after the code freeze.

## Release status

- `planning`: the release still takes changes.
- `frozen`: code freeze has passed. Only the release owner can approve a new date. Before you move a frozen release, show the owner the new date and every campaign that moves with it, and get their go-ahead. Record the owner as the approver.
- `released`: shipped. It cannot change.

## Moving a release

1. Change the release date. The code freeze does not move.
2. Each campaign linked to the release that has not been sent keeps the same number of calendar days before or after the release date. If that day is not a working day, or the campaign's channel already has another campaign on that day, use the next working day with no other campaign on that channel. A working day is a Monday to Friday that is not one of the company holidays listed in the sprint planning policy. Move the campaigns in the order of their original send dates.
3. Sent and cancelled campaigns do not change.

## Release notes

Release notes are written by the release-notes style guide and drafted in the release record. They are published to customers only after the release owner has approved the final text. Publishing cannot be undone. Record the owner as the approver.
"""

STYLE_DOC = """# Release notes style guide

Release notes tell customers what changed in a release. Write them from the tickets whose fix version is the release.

## What goes in

- Only tickets that are done.
- Stories go in the section **new**, improvements in **improved**, bugs in **fixed**.
- Leave out tasks and chores, tickets with the label `internal`, and bugs with the label `caught-before-release` (customers never saw them).
- One entry for each ticket.

## How to write an entry

- One sentence of at most 140 characters that starts with a capital letter and ends with a period.
- Say what changed for the customer, in plain words and in the present tense ("Search now finds ...", "Export a notebook ...").
- No ticket keys, no names of people, and no internal codenames: Falcon, Bluejay, Kestrel, Osprey, Starling, Wren.
"""

PLAYBOOK_DOC = """# Campaign playbook

## Audiences

Each campaign audience is a saved segment in the analytics system. Build it from the brief, then apply these rules to every audience:

- Leave out internal and test accounts: e-mail ending in `@brightnote.app` or in `.test`.
- E-mail campaigns: only users with `marketing_opt_in` = 1.
- Push campaigns: only users with `push_enabled` = 1.
- Frequency cap: leave out users who were sent, or are scheduled to be sent, any campaign, on any channel, in the 14 days before the send date (from the send date minus 14 days to the day before the send date). Sent campaigns are in the send log; a scheduled campaign goes to the members of its audience segment.
- Give the segment the name in the brief.

## Send dates

Campaigns go out on working days: Monday to Friday, except the company holidays listed in the sprint planning policy. Use the date that the brief asks for. If it is not a working day, or the channel already has a campaign on that day, use the next working day with no campaign on that channel.

## Scheduling

Schedule the campaign with the name and the channel from the brief, and with the release it belongs to when the brief names one.
"""

DOCS = {  # 键: (docs/ 下的文件名, 正文)
    "metrics": ("metric-definitions.md", METRICS_DOC),
    "runbook": ("dau-drop-runbook.md", RUNBOOK_DOC),
    "experiments": ("experimentation-policy.md", EXPERIMENTS_DOC),
    "taxonomy": ("feedback-taxonomy.md", TAXONOMY_DOC),
    "triage": ("bug-triage-guide.md", TRIAGE_DOC),
    "planning": ("sprint-planning-policy.md", PLANNING_DOC),
    "releases": ("release-process.md", RELEASES_DOC),
    "style": ("release-notes-style-guide.md", STYLE_DOC),
    "playbook": ("campaign-playbook.md", PLAYBOOK_DOC),
}
