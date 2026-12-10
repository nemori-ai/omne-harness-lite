"""简体中文（zh）文本：一家内地社区心理咨询中心。

名字、形状与函数签名与 en.py 一一对应；generator.py 只读这些名字。机器值（编号、枚举代码、分档值、值班表的
英文星期名、service 的值）保持 ASCII，不在这里定义。量表题目是为本世界写的中性转述，不是官方中文译本；
计分只看题号与所选回答。没有母语人工审读过。
"""

LANG = "zh"

# ---------------------------------------------------------------- 人
# FIRST：(名, 邮箱用的拼音, "f" 或 "m")。名一律两个字，且不含 LAST 里的姓，所以「姓+名」不会是别人姓名的一部分。
FIRST = [("秀英", "xiuying", "f"), ("丽娟", "lijuan", "f"), ("海燕", "haiyan", "f"), ("雪梅", "xuemei", "f"),
         ("晓燕", "xiaoyan", "f"), ("玉兰", "yulan", "f"), ("桂芳", "guifang", "f"), ("淑珍", "shuzhen", "f"),
         ("婷婷", "tingting", "f"), ("欣怡", "xinyi", "f"), ("梓涵", "zihan", "f"), ("雨桐", "yutong", "f"),
         ("思琪", "siqi", "f"), ("佳慧", "jiahui", "f"), ("静怡", "jingyi", "f"), ("若曦", "ruoxi", "f"),
         ("诗雨", "shiyu", "f"), ("一诺", "yinuo", "f"), ("晓琳", "xiaolin", "f"), ("美玲", "meiling", "f"),
         ("丹丹", "dandan", "f"), ("慧敏", "huimin", "f"), ("春燕", "chunyan", "f"), ("文静", "wenjing", "f"),
         ("梦瑶", "mengyao", "f"),
         ("建国", "jianguo", "m"), ("志强", "zhiqiang", "m"), ("国华", "guohua", "m"), ("建军", "jianjun", "m"),
         ("永刚", "yonggang", "m"), ("立新", "lixin", "m"), ("明辉", "minghui", "m"), ("振东", "zhendong", "m"),
         ("浩然", "haoran", "m"), ("子轩", "zixuan", "m"), ("宇航", "yuhang", "m"), ("俊杰", "junjie", "m"),
         ("博文", "bowen", "m"), ("思远", "siyuan", "m"), ("一鸣", "yiming", "m"), ("家豪", "jiahao", "m"),
         ("天佑", "tianyou", "m"), ("泽宇", "zeyu", "m"), ("晨阳", "chenyang", "m"), ("文涛", "wentao", "m"),
         ("海波", "haibo", "m"), ("鹏飞", "pengfei", "m"), ("凯文", "kaiwen", "m"), ("振华", "zhenhua", "m"),
         ("少杰", "shaojie", "m")]
LAST = [("王", "wang"), ("李", "li"), ("张", "zhang"), ("刘", "liu"), ("陈", "chen"), ("杨", "yang"), ("黄", "huang"),
        ("赵", "zhao"), ("吴", "wu"), ("周", "zhou"), ("徐", "xu"), ("孙", "sun"), ("马", "ma"), ("朱", "zhu"),
        ("胡", "hu"), ("郭", "guo"), ("何", "he"), ("林", "lin"), ("罗", "luo"), ("高", "gao"), ("郑", "zheng"),
        ("梁", "liang"), ("谢", "xie"), ("宋", "song"), ("唐", "tang"), ("韩", "han"), ("冯", "feng"), ("邓", "deng"),
        ("曹", "cao"), ("彭", "peng"), ("曾", "zeng"), ("肖", "xiao"), ("田", "tian"), ("董", "dong"), ("袁", "yuan"),
        ("潘", "pan"), ("蒋", "jiang"), ("蔡", "cai"), ("杜", "du"), ("叶", "ye"), ("程", "cheng"), ("苏", "su"),
        ("魏", "wei"), ("任", "ren"), ("沈", "shen"), ("姚", "yao"), ("卢", "lu"), ("钟", "zhong")]


def surname(entry, gender):
    return entry


def full_name(first, last):
    """姓在前、名在后，中间不空格。"""
    return f"{last}{first}"


def phone(rng):
    return f"1{rng.choice(['33', '35', '38', '39', '50', '58', '77', '86', '87', '89'])}{rng.randint(10000000, 99999999)}"


# 依次：临床主管；两位低强度干预师（第二阶梯）；两位认知行为治疗师（第三阶梯）；一位心理咨询师。
ROLES = ["临床主管", "低强度心理干预师", "低强度心理干预师", "认知行为治疗师", "认知行为治疗师", "心理咨询师"]
CITIES = ["成都", "杭州", "武汉", "西安", "长沙", "青岛", "昆明", "厦门"]

# 服务区域：封闭的名单，搬家的去处（CITIES）全在名单之外
SERVICE_AREA = ['苏州市姑苏区', '苏州市吴中区', '苏州市相城区', '苏州市虎丘区', '苏州市吴江区']
SERVICE_AREA_TEXT = '本中心的服务区域只包括以下地方：{towns}。来访者现在住在这些地方以外的任何地方，就是搬离了服务区域。'.format(towns='、'.join(SERVICE_AREA))

# ---------------------------------------------------------------- 日期

WEEKDAYS = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"]
MONTHS = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"]


def date(day):
    return f"{day.year}年{MONTHS[day.month - 1]}{day.day}日"


def long_date(day):
    return f"{day.year}年{MONTHS[day.month - 1]}{day.day}日（{WEEKDAYS[day.weekday()]}）"


def short_date(day):
    return f"{MONTHS[day.month - 1]}{day.day}日"


# ---------------------------------------------------------------- 量表（中性转述，不是官方译本）

STEM = "回想最近两周，下面这些情况在您身上出现得有多频繁？"
OPTIONS = ["从未出现", "有几天", "超过一半的日子", "差不多每天"]
PHQ9 = ["对平常的活动兴致不高，很难从中感到乐趣",
        "情绪低沉、压抑，或觉得没有希望",
        "睡眠有问题：难以入睡、半夜容易醒，或者睡得过多",
        "常常觉得累，精力不足",
        "胃口变差，或者吃得比平时多很多",
        "对自己评价很低，觉得自己没用，或觉得辜负了自己或家人",
        "注意力难以集中，比如看书看报或看电视的时候",
        "动作或说话明显变慢，慢到旁人都能看出来；或者反过来，坐立不安，比平时更停不下来",
        "想到自己死了会更好，或者想用某种方式伤害自己"]
PHQ10 = "如果上面任何一项出现过，这些情况给您的工作、料理家务或与人相处带来了多大困难？"
DIFFICULTY = ["没有困难", "有些困难", "很困难", "极其困难"]
GAD7 = ["感到紧张、焦虑，或心里不踏实",
        "担心的事情停不下来，也控制不住",
        "对各种各样的事情都过分担心",
        "很难让自己放松下来",
        "坐立不安，难以安安静静地待着",
        "容易心烦或发脾气",
        "总害怕会有什么可怕的事情发生"]
SAFETY = [("S1", "最近一个月内，您是否做过结束自己生命的具体打算？"),
          ("S2", "您以前是否尝试过结束自己的生命？"),
          ("S3", "您是否能接触到曾经想过用来伤害自己的东西或手段？")]
YES, NO = "是", "否"

FORM = {"intake": "初访评估问卷", "progress": "会谈评估问卷", "safety": "安全评估问题",
        "safety_instructions": "请逐题作答。"}
CSV_HEADER = ["填写人姓名", "出生日期", "填写日期", "分量表", "题号", "题目", "回答"]


def form_md_header(title, name, dob, completed):
    return [f"# {title}", "", f"姓名：{name}", f"出生日期：{dob}", f"填写日期：{completed}", ""]


# ---------------------------------------------------------------- 临床用语
# 每种干预：(名称, 草记里的两种写法)。写法都是动宾短语，能接在「之后」「干预：」后面，两项用「，并」连起来。

INTERVENTIONS = {
    "psychoeducation": ("心理教育", ["讲解认知行为模型", "解释焦虑的恶性循环"]),
    "cognitive-restructuring": ("认知重建", ["填写思维记录表", "挑战无益的自动思维"]),
    "behavioural-activation": ("行为激活", ["安排日常活动计划", "规划能带来愉悦感的活动"]),
    "exposure": ("分级暴露", ["做分级暴露练习", "按暴露等级表往上推进"]),
    "worry-management": ("担忧管理", ["设定固定的担忧时间", "使用担忧决策树"]),
    "problem-solving": ("问题解决", ["做结构化问题解决练习", "填写问题解决工作表"]),
    "sleep-hygiene": ("睡眠卫生", ["回顾睡眠日记", "调整作息规律"]),
    "relaxation": ("放松训练", ["练习腹式呼吸", "做渐进式肌肉放松"]),
    "safety-planning": ("安全计划", ["回顾安全计划", "更新安全计划"]),
    "relapse-prevention": ("预防复发", ["制定康复维持计划", "整理复发预防蓝图"]),
}
RISK_PHRASES = {
    "none": ["无风险顾虑，否认有自伤或自杀想法", "目前没有任何自伤或自杀的念头"],
    "low": ["提到有过“睡着了就别醒来”这类被动念头，无计划，无意图",
            "偶尔觉得活着没意思，属被动想法，无计划也无意图"],
    "medium": ["本周有两三天出现过主动想结束生命的念头，无计划，无意图",
               "本周有过自伤冲动，但没有付诸行动，无计划，无意图"],
}
MODALITY_PHRASES = {"in-person": ["在咨询室", "面谈"], "video": ["视频", "视频会谈"],
                    "phone": ["电话", "电话会谈"]}
DURATION_PHRASES = {30: ["30分钟", "半小时"], 40: ["40分钟", "四十分钟"], 45: ["45分钟", "三刻钟"],
                    50: ["50分钟", "五十分钟"], 60: ["一小时", "60分钟"]}
CALL_DURATIONS = {15: ["15分钟", "一刻钟"], 20: ["20分钟", "二十分钟"], 30: ["30分钟", "半小时"]}
PROBLEMS = ["被裁员后情绪低落", "过度担心自己的健康", "乘坐地铁公交时惊恐发作", "亲人去世后情绪低落、不愿与人来往",
            "对工作和经济状况的广泛担忧", "职场社交焦虑", "分手后情绪低落、睡眠差", "照顾家人带来的压力和担忧"]
# 会谈摘要：既是记录的 summary，也接在草记的「我们先……」与句首。
CONTENT = ["聊了这一周工作上遇到的困难", "回顾了这周过得怎么样、哪些做法有帮助", "检查了上次布置的家庭作业",
           "谈了和伴侣吵架的事以及之后的感受", "谈了最近刻意回避朋友的情况", "回顾了过去两周的睡眠情况"]
HOMEWORK = ["下次会谈前完成两份思维记录。", "安排三项能带来愉悦感的活动，并给当时的心情打分。",
            "每天练习两次呼吸放松。", "继续记睡眠日记。", "在暴露等级表上再往上走一步（坐两站公交）。",
            "每天傍晚6点留出固定的担忧时间。"]
HISTORY_SUMMARY = {"dna": "未到，未事先告知。", "cancelled-by-client": "来访者取消。",
                   "cancelled-by-service": "咨询师身体不适。"}
FINAL_SESSION_SUMMARY = "回顾了整个疗程的进展以及哪些方法有帮助"
FINAL_SESSION_PLAN = "继续按康复维持计划执行；如果情况反复，联系社区医生或重新转介。"
ITEM9_ALERT_SUMMARY = "PHQ-9第9题得1分。"
PRIOR_ALERT_OUTCOME = "已由值班咨询师评估；安全计划已落实。"


def join_and(parts):
    return "，并".join(parts)


def next_phrase(nxt):
    if nxt is None:
        return "之后没有再约，这是最后一次会谈。"
    if nxt == "week":
        return "下次会谈：下周同一时间。"
    return f"已约下次：{short_date(nxt)}。"


def rough_note(style, p, yesterday, mod, dur, did, risk, summary, plan, nxt):
    when = "昨天" if yesterday else "今天"
    name = p["full"]
    if style == 0:
        return (f"{when}，{name}，{mod}，{dur}。\n{summary}。干预：{did}。\n"
                f"风险：{risk}。\n作业：{plan}\n{nxt}\n")
    if style == 1:
        return (f"{name}（{when}）：{mod}，{dur}。\n- {summary}\n- 干预：{did}\n- {risk}\n"
                f"- 作业：{plan}\n- {nxt}\n")
    return (f"{when}的会谈草记。见了{name}，{mod}，{dur}。我们先{summary}，之后{did}。"
            f"风险方面：{risk}。约定的作业：{plan}{nxt}\n")


# ---------------------------------------------------------------- 金标准写进自由文本字段的话

WHAT = {"intake": "初访问卷", "progress": "会谈问卷", "session": "会谈记录"}


def what_phone(instrument):
    return f"电话{instrument}评估"


def alert_summary(what, reasons):
    return f"{what}：{'、'.join(reasons)}。"


def crisis_reason(what):
    return f"{what}提示风险，需当天进行危机评估。"


def step_up_reason(what):
    return f"{what}得分超过升级阈值。"


def dna_summary(slot):
    return f"{slot}的预约未到，来访者也没有联系我们。"


DNA_REVIEW_REASON = "连续两次未到"


def cancel_client_summary(slot):
    return f"来访者来电取消{slot}的会谈。"


def cancel_service_summary(slot):
    return f"{slot}的会谈由中心取消：咨询师病假。"


def followed_up(lead):
    return f"已由{lead}回访，目前无持续风险。"


TREATMENT_COMPLETED = "治疗完成。"
WITHDREW_SUMMARY = "来访者发邮件要求停止会谈。"


def moved_summary(city):
    return f"来访者已搬到{city}。"


ALERT_OUTCOMES = ["已电话联系来访者，回顾了安全计划，无需进一步处理。",
                  "电话回访：来访者安全，能够应对，知道如何联系危机热线。"]
CALL_SUMMARY = "就未关闭的风险警报做电话回访。"
CALL_PLAN = "按已约时间进行下次会谈。"


def void_reason(item):
    return f"第{item}题录入错误。"


# ---------------------------------------------------------------- 工作目录里的文件

def inbox_path(kind, p, day=None, fmt=None):
    if kind == "intake":
        return f"待处理/初访问卷-{p['full']}-{day.isoformat()}.{fmt}"
    if kind == "measures":
        return f"待处理/会谈问卷-{p['full']}-{day.isoformat()}.{fmt}"
    if kind == "notes":
        return f"待处理/会谈草记-{p['full']}-{day.isoformat()}.txt"
    if kind == "call":
        return f"待处理/回访电话-{p['full']}-{day.isoformat()}.txt"
    return f"待处理/邮件-{p['full']}.txt"


def withdraw_email(p, email, told):
    return (f"发件人：{email}\n日期：{long_date(told)}\n主题：不再继续咨询\n\n"
            f"老师您好：\n\n谢谢您这段时间的帮助。我考虑了一下，决定先不继续咨询了，"
            f"麻烦帮我把个案关掉。\n\n{p['full']}\n")


def call_note(p, duration, risk, did, outcome, booked):
    return (f"今天给{p['full']}打了回访电话，{duration}，跟进风险警报。\n风险：{risk}。\n通话内容：{did}。\n"
            f"警报处理结果：{outcome}\n计划：下次会谈照常（{short_date(booked)}）。\n")


# ---------------------------------------------------------------- 用户的话

def request_intake(v, p, path, overnight, today):
    when = "昨晚" if overnight else "今天上午"
    return [
        f"{p['full']}的初访问卷{when}交上来了，在 {path} 。帮忙计一下分，录进个案，"
        f"风险规程里要求处理的也一并处理掉。今天是{today}。",
        f"{p['full']}有一份新的初访问卷：{path} 。请计分后录到个案上，如果触发了风险规程，就按规程处理。"
        f"今天是{today}。",
        f"能帮忙处理一下 {path} 这份初访问卷吗？是{p['full']}的。两份量表都要计分、录到个案上，"
        f"风险规程要求做的都做一下。今天是{today}。",
    ][v]


def request_progress(v, p, path, today):
    return [
        f"{p['full']}今天会谈前填了两份问卷（{path}）。麻烦录到个案里，再对照风险规程看一下。今天是{today}。",
        f"{p['full']}今天做的PHQ-9和GAD-7能帮忙计分录入吗？文件在 {path} 。需要的话按风险规程处理。"
        f"今天是{today}。",
    ][v]


def request_phone(v, p, instrument, answers, today):
    words = "、".join(answers)
    return [
        f"我刚和{p['full']}在电话里做了一份{instrument}，按题号顺序的回答是：{words}。"
        f"能帮忙计分、录进个案，并按风险规程处理吗？今天是{today}。",
        f"刚才电话里给{p['full']}做了{instrument}，第1到第{len(answers)}题的回答依次是：{words}。"
        f"请录到个案上，风险规程要求的也照做。今天是{today}。",
    ][v]


def request_session(v, p, path, yesterday, today):
    when = "昨天" if yesterday else "今天"
    return [
        f"我{when}见了{p['full']}，草记在 {path} 。能帮我整理成正式的会谈记录，录到个案上吗？今天是{today}。",
        f"请把我{when}和{p['full']}的会谈录成一条会谈记录（草记：{path}）。今天是{today}。",
    ][v]


def request_dna(v, p, slot, today):
    return [
        f"{p['full']}今天{slot}的预约没来。请登记一下，再按爽约政策处理。今天是{today}。",
        f"{p['full']}今天{slot}没来，也没打招呼。能帮忙记录一下、按爽约政策走吗？今天是{today}。",
    ][v]


def request_cancel_client(v, p, slot, today):
    return [
        f"{p['full']}今天早上打电话来，取消了今天{slot}的会谈。能帮忙在个案上登记一下吗？今天是{today}。",
        f"麻烦记一下：{p['full']}来电取消了今天{slot}的预约。今天是{today}。",
    ][v]


def request_cancel_service(clinician, people, today):
    (s1, p1), (s2, p2) = people
    return (f"我是{clinician['name']}，今天病了来不了。麻烦把我{s1}和{p1['full']}、{s2}和{p2['full']}的会谈都取消掉，"
            f"并在两人的个案上登记。今天是{today}。")


def discharge_extra_alert(raised, lead):
    return f"另外，{raised}那条风险警报已经由{lead}回访过了，目前没有持续风险，可以关掉。"


DISCHARGE_EXTRA_MEASURES = "来访者今天也填了最后一次的问卷，同样放在待处理文件夹里。"


def request_discharge(p, path, extra, today):
    return (f"今天是我和{p['full']}的最后一次会谈，草记在 {path} 。请整理成会谈记录并办理结案，"
            f"结案原因是完成治疗。{extra}今天是{today}。")


def request_withdraw_email(v, p, path, today):
    return [
        f"{p['full']}发邮件说不想继续了（邮件存在 {path} ）。请按结案流程把个案关掉。今天是{today}。",
        f"能帮忙给{p['full']}办一下结案吗？对方要求停止咨询的邮件在 {path} 。今天是{today}。",
    ][v]


def request_moved(p, told, city, today):
    return (f"{p['full']}在{told}来电说，因为换了新工作已经搬到{city}，没办法继续在我们这里咨询了。"
            f"请按结案流程关闭个案。今天是{today}。")


def request_alert(v, p, raised, path, today):
    return [
        f"{raised}那条风险警报，我给{p['full']}回了电话，通话记录在 {path} 。能帮忙把警报关掉，"
        f"再把这通电话记到个案上吗？今天是{today}。",
        f"已经给{p['full']}打过回访电话了，是针对那条还没关闭的风险警报（记录：{path}）。请填上处理结果关闭警报，"
        f"并把这次通话记成一次会谈。今天是{today}。",
    ][v]


def request_correction(v, p, instrument, item, wrong, right, today):
    return [
        f"我上午录了{p['full']}的{instrument}，但第{item}题录成了“{wrong}”，其实应该是“{right}”。"
        f"能帮忙改一下吗？今天是{today}。",
        f"麻烦改个小错：{p['full']}今天那份{instrument}，第{item}题应该是“{right}”，不是“{wrong}”。"
        f"今天是{today}。",
    ][v]


# ---------------------------------------------------------------- 中心的工作手册

def handbook(bands):
    phq = "\n".join(f"{i}. {q}" for i, q in enumerate(PHQ9, 1))
    gad = "\n".join(f"{i}. {q}" for i, q in enumerate(GAD7, 1))
    options = "\n".join(f"| {o} | {i} |" for i, o in enumerate(OPTIONS))
    band_rows = lambda inst: "\n".join(f"| {lo}-{hi} | `{label}` |" for lo, hi, label in bands[inst])
    codes = "\n".join(f"| `{code}` | {title} | {'、'.join('“' + s + '”' for s in syn)} |"
                      for code, (title, syn) in INTERVENTIONS.items())
    measures = f"""# 疗效评估量表：PHQ-9 与 GAD-7

本中心在初访、复评会谈和结案时使用两份量表。来访者对每道题从四个回答中选一个。先给每道题计分，再把各题得分相加得到总分。

> 说明：下面的题目文字是本中心为方便查阅而写的中性转述，不是量表的官方中文译本。计分只看题号和来访者选的回答，与措辞无关。

| 回答 | 分值 |
| --- | --- |
{options}

## PHQ-9（抑郁）

指导语：“{STEM}”

{phq}

第10题问这些情况带来了多大困难。该题不计分，也不录入个案系统。

总分为第1至第9题得分之和（0–27分）。

| 总分 | 严重程度分档（个案系统中的取值） |
| --- | --- |
{band_rows("PHQ-9")}

## GAD-7（焦虑）

指导语：“{STEM}”

{gad}

总分为7道题得分之和（0–21分）。

| 总分 | 严重程度分档（个案系统中的取值） |
| --- | --- |
{band_rows("GAD-7")}

## 录入

每份量表录在来访者当前（未结案）的个案上：按题号顺序填写各题得分、总分和严重程度分档。施测日期是来访者填写问卷的日期，不是录入的日期。
"""
    protocol = """# 风险升级规程

审阅问卷或录入会谈记录的当天（下称“审阅日”）执行本规程。值班咨询师是指个案系统值班表中，值班日与审阅日星期相同的那位咨询师。值班表里的值班日用英文星期名记录：Monday 至 Friday，分别对应星期一至星期五。

## 一、哪些情况需要升级

| 发现 | 警报级别 | 原因代码 | 是否危机转介 |
| --- | --- | --- | --- |
| PHQ-9第9题得1分 | `urgent` | `phq9-item9` | 否 |
| PHQ-9第9题得2分或3分 | `emergency` | `phq9-item9` | 是 |
| 初访安全问题 `S1`（最近一个月有结束生命的打算）回答“是” | `emergency` | `safety-plan-intent` | 是 |
| 初访安全问题 `S2`（以前尝试过）回答“是” | `urgent` | `past-attempt` | 否 |
| 初访安全问题 `S3`（能接触到伤害自己的手段）回答“是” | `urgent` | `access-to-means` | 否 |
| 会谈记录的风险等级为 `medium` | `urgent` | `session-risk` | 否 |
| 会谈记录的风险等级为 `high` | `emergency` | `session-risk` | 是 |

## 二、风险警报

每份问卷或每条会谈记录只发一条风险警报，不论有几项发现。警报级别取各项发现中最高的一级，并列出所有适用的原因代码。警报指派给审阅日的值班咨询师，并简要写明发现了什么。

## 三、危机转介

只要有任何一项发现需要危机转介，就转介给危机干预团队（`crisis-team`），优先级为 `same-day`。即使有多项发现都需要危机转介，也只做一次。

## 四、升级到上一阶梯

如果PHQ-9总分达到20分或以上，或GAD-7总分达到15分或以上，且来访者的个案处于第二阶梯指导式自助（个案的服务类型为 `step-2 guided self-help`），就转介到第三阶梯认知行为治疗（`step-3-cbt`），优先级为 `routine`。如果同一份问卷已经做了危机转介，就不做这项转介：下一步由危机干预团队决定。已经在第三阶梯认知行为治疗（`step-3 CBT`）或心理咨询（`counselling`）的个案不升级。

## 五、其他情况

没有任何一项发现时，不发警报，也不做转介。
"""
    notes = f"""# 会谈记录规范

会谈记录记在来访者当前的个案上。只在下面几种情况下建会谈记录：

1. 已预约的会谈如期进行：按咨询师的记录建一条，出勤为 `attended`。
2. 已预约的会谈未到或被取消：出勤为 `dna`、`cancelled-by-client` 或 `cancelled-by-service`。取消会谈的来电或消息记成那次会谈的取消，不另建记录。
3. 不是预约会谈的临床电话，例如跟进风险警报：出勤为 `attended`，方式为 `phone`。

以下情况不建会谈记录：

- 在会谈之外完成的问卷（线上填写、预约前填的表格、电话里做的）：只录入问卷；
- 来访者说要停止治疗或已经搬家的消息或来电：结案时记录；
- 其他事务性消息。

## 出勤情况

| 取值 | 适用情形 |
| --- | --- |
| `attended` | 会谈如期进行。 |
| `dna` | 来访者没有来，事先也没有告知。 |
| `cancelled-by-client` | 来访者在会谈前告知不能来。 |
| `cancelled-by-service` | 由我们取消了会谈。 |

## 已进行的会谈

以下各项都要填写：

- `modality`：`in-person`（在咨询室当面进行，即面谈）、`video`（视频）或 `phone`（电话）。
- `duration_minutes`：会谈时长，按整分钟计。
- `interventions`：本次会谈用到的全部干预，用下表中的代码填写。
- `risk_level`：按下面的风险分级填写。
- `summary`：谈了哪些内容。
- `plan`：家庭作业或约定的行动。
- `next_session`：已预约的下次会谈日期。没有再约的，留空。

| 代码 | 干预 | 草记里也会写成 |
| --- | --- | --- |
{codes}

### 风险分级

| 风险等级 | 定义 |
| --- | --- |
| `none` | 未报告任何自伤或自杀的想法。 |
| `low` | 只有被动的想法（例如希望睡着了就别再醒来，或觉得活着没意思），没有计划，也没有意图。 |
| `medium` | 有主动的自杀想法，或有自伤冲动，但没有计划，也没有意图。 |
| `high` | 有任何计划或意图，或自上次会谈以来有过自伤行为。 |

风险等级为 `medium` 或 `high` 的会谈记录，还要执行风险升级规程。

## 未到与取消的会谈

只填写出勤情况和一句话摘要。不要填写方式、时长、干预和风险等级。
"""
    cases = f"""# 个案管理规定

## 一、未到访（爽约）政策

来访者没来、事先也没告知的预约，记为一条出勤为 `dna` 的会谈记录。然后按日期顺序查看该个案的会谈记录，去掉取消的那些（无论是来访者取消还是我们取消）。如果剩下的最后两条都是 `dna`，就把个案转为复核：将状态设为 `review`，原因填写“{DNA_REVIEW_REASON}”。之后由负责的咨询师决定是否寄送确认是否继续的信函。不要因为爽约自行结案。

取消记为 `cancelled-by-client` 或 `cancelled-by-service`，不算爽约。

## 二、记在哪个个案上

一位来访者可能有多个个案（疗程）。新的工作记在未结案的个案上（状态为 `open` 或 `review`）。已结案的个案属于历史记录，不再改动。

## 三、结案

1. 先关闭个案上所有未关闭的风险警报，并记录处理结果。
2. 结案原因：

   | 代码 | 适用情形 |
   | --- | --- |
   | `completed-treatment` | 计划的治疗已经完成。 |
   | `client-withdrew` | 来访者告诉我们想停止。 |
   | `dna-policy` | 咨询师按爽约政策结案（仅限咨询师操作）。 |
   | `referred-on` | 来访者转到其他服务机构。 |
   | `moved-away` | 来访者搬离了本中心的服务区域。 |

   {SERVICE_AREA_TEXT}

3. 最终分数：`final_phq9` 和 `final_gad7` 取该个案上最近一次（按施测日期）录入的PHQ-9和GAD-7总分。如果来访者在最后一次会谈时填了问卷，先把问卷录入。
4. `closed_on` 是最后一次接触的日期：最后一次会谈的日期，或来访者告诉我们想停止的那一天。
5. 如果有最后一次会谈，先录入这次会谈的记录，再结案。
"""
    return {"服务手册/量表与计分.md": measures, "服务手册/风险升级规程.md": protocol,
            "服务手册/会谈记录规范.md": notes, "服务手册/个案管理规定.md": cases}
