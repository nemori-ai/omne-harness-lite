"""People Ops 世界的简体中文文本。接口与规则见 en.py；键不改，只改值。"""

CODE = "zh"

# (姓, 拼音)；(名, 拼音, 性别)
LAST = [("王", "wang"), ("李", "li"), ("张", "zhang"), ("刘", "liu"), ("陈", "chen"), ("杨", "yang"), ("黄", "huang"),
        ("赵", "zhao"), ("吴", "wu"), ("周", "zhou"), ("徐", "xu"), ("孙", "sun"), ("马", "ma"), ("朱", "zhu"),
        ("胡", "hu"), ("郭", "guo"), ("何", "he"), ("高", "gao"), ("林", "lin"), ("罗", "luo"), ("郑", "zheng"),
        ("梁", "liang"), ("谢", "xie"), ("宋", "song"), ("唐", "tang"), ("韩", "han"), ("冯", "feng"), ("邓", "deng"),
        ("曹", "cao"), ("彭", "peng"), ("曾", "zeng"), ("肖", "xiao"), ("田", "tian"), ("董", "dong"), ("潘", "pan"),
        ("袁", "yuan"), ("蒋", "jiang"), ("蔡", "cai"), ("余", "yu"), ("杜", "du"), ("叶", "ye"), ("程", "cheng"),
        ("魏", "wei"), ("苏", "su"), ("吕", "lv"), ("丁", "ding"), ("沈", "shen"), ("姚", "yao"), ("欧阳", "ouyang"),
        ("司马", "sima")]
FIRST = [("伟", "wei", "m"), ("强", "qiang", "m"), ("磊", "lei", "m"), ("洋", "yang", "m"), ("勇", "yong", "m"),
         ("军", "jun", "m"), ("杰", "jie", "m"), ("涛", "tao", "m"), ("明", "ming", "m"), ("超", "chao", "m"),
         ("浩然", "haoran", "m"), ("子轩", "zixuan", "m"), ("宇航", "yuhang", "m"), ("志强", "zhiqiang", "m"),
         ("建华", "jianhua", "m"), ("思远", "siyuan", "m"), ("俊杰", "junjie", "m"), ("文博", "wenbo", "m"),
         ("天宇", "tianyu", "m"), ("嘉豪", "jiahao", "m"), ("晨阳", "chenyang", "m"), ("一鸣", "yiming", "m"),
         ("国栋", "guodong", "m"), ("立新", "lixin", "m"), ("海峰", "haifeng", "m"), ("博文", "bowen", "m"),
         ("芳", "fang", "f"), ("娜", "na", "f"), ("敏", "min", "f"), ("静", "jing", "f"), ("丽", "li", "f"),
         ("婷", "ting", "f"), ("雪", "xue", "f"), ("慧", "hui", "f"), ("欣怡", "xinyi", "f"), ("梓涵", "zihan", "f"),
         ("雨桐", "yutong", "f"), ("诗琪", "shiqi", "f"), ("佳怡", "jiayi", "f"), ("晓燕", "xiaoyan", "f"),
         ("秀英", "xiuying", "f"), ("玉兰", "yulan", "f"), ("思琪", "siqi", "f"), ("婉清", "wanqing", "f"),
         ("若曦", "ruoxi", "f"), ("美玲", "meiling", "f"), ("晓雯", "xiaowen", "f"), ("丹妮", "danni", "f"),
         ("颖", "ying", "f"), ("文静", "wenjing", "f"), ("海燕", "haiyan", "f"), ("梦瑶", "mengyao", "f")]


def person(rng):
    family, family_py = rng.choice(LAST)
    given, given_py, gender = rng.choice(FIRST)
    name = family + given
    return {"name": name, "gender": gender, "email": f"{given_py}.{family_py}", "ref": name, "sign": name}


def honor(name):
    return name


def join(names):
    return names[0] if len(names) == 1 else "、".join(names[:-1]) + "和" + names[-1]


def slug(name):
    return name.replace(" ", "")


WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"]


def long_date(day, weekday=True):
    text = f"{day.year}年{day.month}月{day.day}日"
    return f"{text}（星期{WEEKDAYS[day.weekday()]}）" if weekday else text


def short_date(day):
    return f"{day.month}月{day.day}日（周{WEEKDAYS[day.weekday()]}）"


DEPT = {"Executive": "总裁办", "Engineering": "技术部", "Finance": "财务部", "Sales": "销售部",
        "Customer Support": "客户支持部", "Warehouse Operations": "仓储运营部", "People": "人力资源部",
        "Marketing": "市场部"}

TITLE = {
    "Chief Executive Officer": "首席执行官",
    "Director of Engineering": "技术总监", "Engineering Manager": "研发经理", "Software Engineer": "软件工程师",
    "Senior Software Engineer": "高级软件工程师", "Data Engineer": "数据工程师", "QA Engineer": "测试工程师",
    "Software Engineer II": "软件工程师（二级）", "Senior Data Engineer": "高级数据工程师",
    "IT Support Technician": "IT 技术支持专员",
    "Controller": "财务总监", "Accounting Manager": "会计经理", "Accountant": "会计", "Senior Accountant": "高级会计",
    "Payroll Specialist": "薪酬专员", "Financial Analyst": "财务分析师",
    "VP of Sales": "销售副总裁", "Sales Manager": "销售经理", "Inside Sales Representative": "电话销售代表",
    "Sales Development Representative": "销售开发代表",
    "Director of Customer Support": "客户支持总监", "Support Manager": "客服经理", "Support Specialist": "客服专员",
    "Senior Support Specialist": "高级客服专员", "Customer Support Specialist": "客户支持专员",
    "Director of Operations": "运营总监", "Warehouse Manager": "仓库经理", "Warehouse Associate": "仓库操作员",
    "Forklift Operator": "叉车司机", "Shipping Clerk": "发货员", "Shift Lead": "班组长", "Delivery Driver": "配送司机",
    "Head of People": "人力资源负责人", "HR Manager": "人力资源经理", "HR Business Partner": "人力资源业务伙伴（HRBP）",
    "Recruiter": "招聘专员", "HR Coordinator": "人事专员",
    "Director of Marketing": "市场总监", "Marketing Manager": "市场经理", "Marketing Specialist": "市场专员",
    "Content Strategist": "内容策划"}

COMPETENCY = {
    "Safety awareness": "安全意识", "Reliability": "可靠性", "Teamwork": "团队协作", "Problem solving": "问题解决",
    "Customer empathy": "客户同理心", "Written communication": "书面沟通", "Troubleshooting": "故障排查",
    "Ownership": "主人翁意识", "Technical accounting": "会计专业能力", "Attention to detail": "细致严谨",
    "Communication": "沟通能力", "Judgment": "判断力", "Technical depth": "技术深度", "Collaboration": "协作能力",
    "Customer service": "客户服务", "Time management": "时间管理", "Payroll knowledge": "薪酬专业知识",
    "Confidentiality": "保密意识", "Resilience": "抗压能力", "Coachability": "可塑性", "Organization": "条理性",
    "Data modeling": "数据建模", "Creativity": "创造力", "Analytics": "数据分析"}

KNOCKOUT = {
    "Can you lift up to 50 pounds?": "您能否搬运重达 50 磅（约 23 公斤）的物品？",
    "Can you work weekend shifts?": "您能否接受周末排班？",
    "Are you available for shifts between 07:00 and 19:00 Central time?": "您能否在美国中部时间 07:00 至 19:00 之间的时段上班？",
    "Do you have a clean driving record for the last 3 years?": "近 3 年内您的驾驶记录是否良好（无违章、无事故）？",
    "Can you be on call one weekend a month?": "您能否每月安排一个周末值班待命？",
    "Are you comfortable making 60 outbound calls a day?": "您能否接受每天拨打 60 通外呼电话？"}

HEADLINE = {
    "Warehouse associate": "仓库操作员", "Order picker": "拣货员", "Forklift operator": "叉车司机",
    "Inventory clerk": "库存管理员", "Customer support specialist": "客户支持专员", "Help desk agent": "服务台坐席",
    "Customer service representative": "客服代表", "Senior accountant": "高级会计", "Staff accountant": "会计",
    "Accounting analyst": "会计分析师", "Software engineer": "软件工程师", "Backend engineer": "后端工程师",
    "Full-stack developer": "全栈开发工程师", "Delivery driver": "配送司机", "Truck driver": "货车司机",
    "Route driver": "线路配送司机", "Payroll specialist": "薪酬专员", "Payroll administrator": "薪资管理员",
    "Payroll coordinator": "薪资协调员", "IT support technician": "IT 技术支持", "Desktop support specialist": "桌面运维专员",
    "Help desk technician": "服务台技术员", "Sales development representative": "销售开发代表",
    "Inside sales representative": "电话销售代表", "Business development rep": "商务拓展代表",
    "Data engineer": "数据工程师", "Analytics engineer": "分析工程师", "Data platform engineer": "数据平台工程师",
    "Marketing specialist": "市场专员", "Digital marketing coordinator": "数字营销专员", "Content marketer": "内容营销"}

SKILL = {
    "inventory": "库存管理", "forklift": "叉车", "picking": "拣货", "shipping": "发货", "RF scanner": "RF 扫描枪",
    "Zendesk": "Zendesk", "live chat": "在线客服", "phone support": "电话支持", "returns": "退换货处理",
    "GAAP": "GAAP", "month-end close": "月结", "reconciliations": "对账", "NetSuite": "NetSuite", "Python": "Python",
    "Go": "Go", "PostgreSQL": "PostgreSQL", "distributed systems": "分布式系统", "route planning": "路线规划",
    "DOT compliance": "DOT 合规", "box truck": "厢式货车", "tractor-trailer": "半挂牵引车", "ADP": "ADP",
    "multi-state payroll": "多州薪资核算", "garnishments": "工资扣押", "year-end W-2": "年度 W-2",
    "Windows": "Windows", "macOS": "macOS", "Active Directory": "Active Directory", "hardware repair": "硬件维修",
    "cold calling": "陌生拜访电话", "Salesforce": "Salesforce", "prospecting": "客户开发", "email sequences": "邮件序列营销",
    "SQL": "SQL", "dbt": "dbt", "Spark": "Spark", "Airflow": "Airflow", "SEO": "SEO", "email marketing": "邮件营销",
    "Google Analytics": "Google Analytics", "copywriting": "文案撰写"}

SEAT = {"Hiring manager": "用人经理", "Functional interviewer": "专业面试官",
        "Cross-functional interviewer": "跨部门面试官", "Interviewer": "面试官 {k}"}

EVENT = {"Team sync": "团队例会", "1:1": "一对一沟通", "Planning": "规划会", "Vendor call": "供应商电话会",
         "Project review": "项目评审", "Focus time": "专注时间", "Training": "培训", "Customer call": "客户电话会",
         "Budget review": "预算评审", "Standup": "站会"}

LABELS = {"out_of_office": "请假：{type}",
          "leave_types": {"vacation": "年假", "sick": "病假", "bereavement": "丧假", "jury-duty": "陪审假",
                          "parental": "育儿假"},
          "interview": "{kind}：{name}",
          "interview_kinds": {"panel": "小组面试", "phone-screen": "电话面试"}}

PAY_NOTE = {"BONUS-PROD": "每周生产奖金", "BONUS-SPOT": "即时奖励"}

LEAVE_REASON = {
    "vacation": ["家庭旅行", "回老家看望父母", "搬家", "参加朋友婚礼", "小长假出游", "孩子放寒假，在家陪孩子", "去海边度假",
                 "处理个人事务"],
    "sick": ["去医院复诊", "流感", "拔智齿", "术后复查", "身体不适"],
    "jury-duty": ["收到陪审传票（复印件已交人力资源部）", "被传召担任陪审员"],
}

RATING = {4: "超出预期", 3: "符合预期", 2: "部分符合", 1: "不符合"}
REC = {"strong-hire": "强烈建议录用", "hire": "建议录用", "no-hire": "不建议录用", "strong-no-hire": "坚决不建议录用"}
COMMENT = {4: ["这方面明显超出要求。", "这是我听过的同类问题里最好的回答之一。", "非常出色，举的例子很具体。"],
           3: ["表现扎实，例子也不错。", "不太需要引导就达到了要求。", "不错，没发现问题。"],
           2: ["需要反复引导。", "有欠缺，回答比较笼统。", "好坏参半——有的地方不错，有的地方偏单薄。"],
           1: ["举不出一个能落地的例子。", "远低于岗位要求。", "全程都很吃力。"]}


def note(style, x):
    lines = []
    if style == 0:
        lines += [f"# 小组面试记录：{x.cand}", "", f"面试官：{x.who}", f"日期：{x.day_long}", "", "评分", ""]
        lines += [f"- {c}：{n}（{w}）。{t}" for c, n, w, t in x.rows]
        lines += ["", f"推荐意见：{x.rec}"]
    elif style == 1:
        lines += [f"{x.cand} - 小组面试，{x.day_short}", f"{x.who}的记录", ""]
        lines += [f"{c} —— {w}。{t}" for c, n, w, t in x.rows]
        lines += ["", f"总体意见：{x.rec}。"]
    else:
        lines += [f"## {x.cand} —— 小组面试（{x.day_long}）", f"_面试官：{x.who}_", "",
                  "| 能力项 | 评分 | 备注 |", "| --- | --- | --- |"]
        lines += [f"| {c} | {n} – {w} | {t} |" for c, n, w, t in x.rows]
        lines += ["", f"**推荐意见：** {x.rec}"]
    return "\n".join(lines) + "\n"


# 称呼随说话人的性别变的，写成「男性说法|女性说法」。
BEREAVE = {"wife": ("妻子", "f"), "husband": ("丈夫", "m"), "partner": ("同居伴侣", "m"), "son": ("儿子", "m"),
           "daughter": ("女儿", "f"), "mother": ("母亲", "f"), "father": ("父亲", "m"), "brother": ("哥哥", "m"),
           "sister": ("姐姐", "f"), "grandmother": ("奶奶", "f"), "grandfather": ("爷爷", "m"),
           "grandson": ("孙子", "m"), "granddaughter": ("孙女", "f"), "mother-in-law": ("岳母|婆婆", "f"),
           "father-in-law": ("岳父|公公", "m"), "sister-in-law": ("嫂子", "f"), "brother-in-law": ("姐夫", "m"),
           "aunt": ("姑姑", "f"), "uncle": ("叔叔", "m"), "niece": ("侄女", "f"), "nephew": ("侄子", "m"),
           "cousin": ("表姐", "f")}


def _rel(x):
    forms = x.rel.split("|")
    return forms[0] if len(forms) == 1 else x.g(forms[0], forms[1])


CASE = {
    "accrual": lambda x: ("年假额度", ["我现在每年能休几天年假？印象中中间涨过一次。", "想问一下，我目前一年的年假是多少天？"]),
    "intro-end": lambda x: ("试用期", [f"我是{x.hire}入职的，试用期的最后一天是哪天？想等试用期结束后订个行程。"]),
    "bereavement": lambda x: ("丧假", [f"我{_rel(x)}上周末过世了，请问我可以休几天丧假？"]),
    "parental-birth": lambda x: ("育儿假", [f"我怀孕了，预产期是{x.due}。请问我能休多久带薪育儿假？"]),
    "parental-partner": lambda x: ("育儿假", [f"我妻子的预产期是{x.due}。请问我能休几周带薪育儿假？"]),
    "parental-adopt": lambda x: ("育儿假", [f"我们在办领养手续，孩子{x.due}正式到家。请问我能休多久育儿假？"]),
    "jury": lambda x: ("陪审假", ["我收到了下个月的陪审传票。今年我还剩几天带薪陪审假？"]),
    "tuition": lambda x: ("学费报销", ["今年我还能报销多少学费？我准备报一门春季课程。"]),
    "sick-balance": lambda x: ("病假余额", ["我还剩几天病假？"]),
}
ESCALATION = {
    "employee-relations": [("申请工作便利安排", "我腰不好，医生建议我用升降桌，并减少搬重物的时间。请问应该找谁，需要提交哪些材料？"),
                           ("关于我的主管", "我的主管经常当着团队的面拿我的口音开玩笑，我想正式反映这件事。")],
    "payroll": [("工资少发", "上次发工资漏算了我周六上的 6 个小时，能帮忙补上吗？"),
                ("补一份 W-2", "我需要一份 2026 年的 W-2，邮寄来的那份找不到了。")],
    "benefits": [("给新生儿加保险", "我儿子上周出生了，想把他加到我的医疗和牙科保险里。"),
                 ("调整 401(k)", "我想调整 401(k) 的缴存比例，另外想换成包含正畸的牙科计划。")],
}
OLD_CASE = ("节假日安排", "你好，今年的总统日是带薪假期吗？")


def case_body(question, x):
    return f"您好：\n\n{question}\n\n谢谢！\n{x.sign}"


MEETING = {"hr-orientation": lambda ref: "人力资源入职介绍",
           "manager-1on1": lambda ref: f"与{ref}一对一沟通",
           "buddy-intro": lambda ref: f"认识你的入职伙伴：{ref}"}

HANDBOOK_FOLDER = "员工手册"
NOTES_FOLDER = "面试记录"
HANDBOOK_FILE = {"benefits-summary": "福利概要.md",
                 "hiring-and-interview-policy": "招聘与面试制度.md",
                 "hr-help-desk-guide": "人力资源服务台指南.md",
                 "leave-and-holiday-policy": "休假与节假日制度.md",
                 "offboarding-checklist": "离职清单.md",
                 "onboarding-checklist": "新员工入职清单.md",
                 "timekeeping-and-pay-policy": "考勤加班与薪酬制度.md"}
DESK_EXAMPLES = ("18 天", "4 周", "1250.00 美元")
YES_NO = ("是", "否")

REQUEST = {
    "panel-schedule": [
        lambda x: f"能帮忙给{x.who}安排一下{x.title}岗位（{x.req}）的小组面试吗？{'两位候选人' if x.n > 1 else '候选人'}"
                  f"已经通过预约链接提交了可面试的时间。今天是{x.today}。",
        lambda x: f"请为{x.who}安排现场小组面试——岗位是{x.title}，职位编号 {x.req}。可面试时间已经在系统里了。今天是{x.today}。",
        lambda x: f"{x.who}已经进入 {x.req}（{x.title}）的小组面试环节，麻烦安排一下{'他们的面试' if x.n > 1 else '面试'}。"
                  f"今天是{x.today}。",
    ],
    "screening": [
        lambda x: f"能帮忙筛一下{x.title}岗位（{x.req}）新收到的申请吗？符合要求的安排电话面试，其余的婉拒。今天是{x.today}。",
        lambda x: f"{x.req}（{x.title}）新来了一批申请人，请帮忙初筛：合格的进电话面试，不合格的拒掉。今天是{x.today}。",
        lambda x: f"我是 {x.req}（{x.title}）的招聘负责人。能帮我把刚投递的申请都初筛一遍吗？合格的推进到电话面试，"
                  f"不合格的拒绝。今天是{x.today}。",
    ],
    "sourcing": [
        lambda x: f"{x.title}这个岗位（{x.req}）的候选人不太够。能从我们的人才库里找些合适的人，跟他们联系一下吗？"
                  f"今天是{x.today}。",
        lambda x: f"请从人才库里为 {x.req}（{x.title}）寻访候选人，并给合适的人发联络邮件。今天是{x.today}。",
        lambda x: f"能从人才库里帮{x.title}岗位（{x.req}）挑一些候选人并联系他们吗？今天是{x.today}。",
    ],
    "debrief": [
        lambda x: f"{x.cand}（{x.title}，{x.req}）的小组面试已经结束了，面试官把记录发给了我，放在「{x.folder}」文件夹里。"
                  f"能帮忙把评分表录进系统，再把{x.ref}推进到对应的阶段吗？今天是{x.today}。",
        lambda x: f"请帮忙收尾{x.cand}在 {x.req} 上的小组面试评议。没填评分表的面试官，记录在「{x.folder}」文件夹里。"
                  f"今天是{x.today}。",
    ],
    "leave-requests": [
        lambda x: f"能帮忙处理一下{x.dept}待审批的请假申请吗？每一条都批准或驳回。今天是{x.today}。",
        lambda x: f"请把{x.dept}待审批的请假申请清一下，年假、病假都算在内。今天是{x.today}。",
        lambda x: f"{x.dept}还没处理的请假申请今天需要定下来，能帮忙逐条处理吗？今天是{x.today}。",
    ],
    "policy-question": [
        lambda x: f"人力资源工单里有几个员工的问题还没回复，能帮忙答一下吗？今天是{x.today}。",
        lambda x: f"请处理一下未结的人力资源工单——手册里有答案的直接回复。今天是{x.today}。",
        lambda x: f"能帮忙今天把人力资源工单里员工的未结问题都处理掉吗？今天是{x.today}。",
    ],
    "timesheet-review": [
        lambda x: f"{x.dept}截至{x.end}的那个工资期，工时表都交上来了，能帮忙审核并批准吗？今天是{x.today}。",
        lambda x: f"请审核{x.dept}提交的 {x.start_iso} 至 {x.end_iso} 的工时表，审核中发现的问题也一并处理。今天是{x.today}。",
    ],
    "overtime-pay": [
        lambda x: f"{x.start_iso} 至 {x.end_iso} 这期工资本周截止。能根据{x.dept}已批准的工时表算出加班费，并加到工资单里吗？"
                  f"今天是{x.today}。",
        lambda x: f"请计算{x.dept}截至{x.end}的工资期的加班费，并录入工资单草稿。今天是{x.today}。",
    ],
    "onboarding": [
        lambda x: f"{x.name}将于{x.start}入职{x.dept}，担任{'新任' if x.lead else ''}{x.title}。能帮忙把入职清单上的事情办好吗？"
                  f"今天是{x.today}。",
        lambda x: f"有新同事要来：{x.name}，{x.title}，{x.dept}，{x.start_short}首日上班{'（全职远程）' if x.remote else ''}。"
                  f"请把入职清单上的事项全部办好。今天是{x.today}。",
    ],
    "offboarding-discharge": [
        lambda x: f"{x.dept}的{x.name}被辞退了，今天下班时生效，今天就是最后一个工作日。能帮忙办一下离职手续吗？今天是{x.today}。",
        lambda x: f"{x.name}（{x.dept}）被解除劳动关系，自今天下班时起生效，今天是最后工作日。请走一下离职流程。今天是{x.today}。",
    ],
    "offboarding-resign": [
        lambda x: f"{x.dept}的{x.name}辞职了。{x.ref}是{x.notice}提出的，最后工作日是{x.last}。请帮忙办理离职手续。"
                  f"今天是{x.today}。",
        lambda x: f"有一个辞职需要处理：{x.name}，{x.dept}。辞职通知是{x.notice}提交的，最后工作日{x.last_short}。"
                  f"能帮忙办一下离职吗？今天是{x.today}。",
    ],
}
