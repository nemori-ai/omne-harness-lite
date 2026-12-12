"""简体中文：一家上海律所的人、文书与用户的交代。名字与 locale_en.py 一一对应。"""

FIRM = {"name": "衡川律师事务所", "office": "上海"}
LAWYERS = [("L-01", "王丽华", "合伙人"), ("L-02", "陈志远", "合伙人（利益冲突审查）"), ("L-03", "刘思敏", "资深律师"),
           ("L-04", "张浩然", "律师"), ("L-05", "赵雅婷", "律师"), ("L-06", "孙伟", "律师助理")]

STEMS = ["华禹", "恒岳", "瑞澄", "嘉澜", "博衡", "泓远", "丰屹", "景熙", "鼎峤", "澄川", "远岫", "晟岚", "汇溪", "启瀚",
         "明崧", "青岑", "怀瑾", "致岭", "润桥", "和曦", "浩邈", "崇峻", "燕湖", "星澈", "云棠", "楚衡", "望舒", "清樾"]
INDUSTRIES = ["物流", "数据", "食品", "生物科技", "货运", "传媒", "能源", "机器人", "软件", "资本", "医疗", "材料", "纺织",
              "医药", "网络", "器械", "矿业", "零售", "检测", "系统", "海洋", "航空", "酿造", "陶瓷"]
SUFFIXES = {"ltdcn": ["有限公司", "有限责任公司"], "jsccn": ["股份有限公司", "股份公司"]}
POSITIONS = ["post"]


def company(co, form=0):
    return f"{co['stem']}{co['ind']}{SUFFIXES[co['code']][form]}"


def variants(co):
    return [company(co, i) for i in range(1, len(SUFFIXES[co["code"]]))]


def short(co):
    return f"{co['stem']}{co['ind']}"


TOPICS = ["日常商事法律咨询", "软件许可", "劳动用工事务", "办公室租约续签", "供应商纠纷", "数据合规审查", "商标管理",
          "融资文件"]
DISPUTES = [(d, d) for d in ["供货合同纠纷", "拖欠许可费纠纷", "经销协议纠纷", "违反质量保证纠纷", "服务协议终止纠纷",
                             "滥用保密信息纠纷"]]
DOC_TYPE = {"Affiliate Agreement": "联盟营销协议", "Agency Agreement": "代理协议", "Co-Branding Agreement": "联名合作协议",
            "Collaboration Agreement": "合作协议", "Consulting Agreement": "咨询服务协议", "Development Agreement": "开发协议",
            "Distribution Agreement": "经销协议", "Endorsement Agreement": "代言协议", "Franchise Agreement": "特许经营协议",
            "Hosting Agreement": "托管服务协议", "IP Agreement": "知识产权协议", "Joint Venture Agreement": "合资协议",
            "License Agreement": "许可协议", "Maintenance Agreement": "维护服务协议", "Manufacturing Agreement": "委托生产协议",
            "Marketing Agreement": "市场推广协议", "Non-Compete Agreement": "竞业限制协议", "Outsourcing Agreement": "外包协议",
            "Promotion Agreement": "推广协议", "Reseller Agreement": "转售协议", "Services Agreement": "服务协议",
            "Sponsorship Agreement": "赞助协议", "Strategic Alliance Agreement": "战略联盟协议", "Supply Agreement": "供货协议",
            "Transportation Agreement": "运输协议"}


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else "、".join(items[:-1]) + "和" + items[-1]


LABELS = {"executed": "签署版", "draft": "第三稿", "received": "收件", "ours": "我方草稿", "cp_paper": "对方文本"}


def markup_label(s):
    return f"{s} 修订稿"


def scan_title(title):
    return f"{title}（签署件扫描）"


def from_email(org):
    return f"{org} 的来信附件"


def m_background(s, topic, name):
    return f"{s} – {topic}", f"{topic}（客户：{name}）。"


def m_advice(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]}", f"就与 {cp} 的{DOC_TYPE[doc_type]}提供法律意见。"


def m_closed_dispute(s, year, cp):
    return f"{s} – 早前纠纷", f"就 {year} 年与 {cp} 的付款纠纷提供法律意见。已结案。"


def m_signing(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]}", f"与 {cp} 的{DOC_TYPE[doc_type]}谈判及签署。"


def m_ongoing(s, topic, client):
    return f"{s} – {topic}", f"为 {client} 提供常年法律服务。"


def m_negotiation(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]}谈判", f"与 {cp} 就{DOC_TYPE[doc_type]}进行谈判。"


def m_review(s, doc_type, cp, client):
    return f"{s} – {DOC_TYPE[doc_type]}审阅", f"为 {client} 审阅与 {cp} 的{DOC_TYPE[doc_type]}。"


def m_client(s, topic, name):
    return f"{s} – {topic}", f"为{name}提供法律服务。"


CLOSED_MATTER = "已结案件。"


def relationship(rel, parent):
    return f"{parent}的{'子公司' if rel == 'subsidiary' else '母公司'}"


def intake_desc(p0, advs, dispute):
    return f"{p0}委托本所代理其与{advs}之间的{dispute}。"


def req_extraction(title, p0, p1, mid, values, flags):
    return (f"麻烦把 {p0} 和 {p1} 之间那份 {title} 的合同档案填一下，文件在案件 {mid} 里。需要填{join(values)}，"
            f"另外还有{join(flags)}这几个是否项。其他档案字段请保持原样。")


def req_filing(title, cp, client):
    return (f"和 {cp} 签的那份 {title} 签字版回来了，现在在文档系统的待归档文件里。{client} 是我们的客户。"
            f"麻烦按规矩归档一下。")


def req_compare(cp, title, mid):
    return (f"{cp} 把 {title} 的修订稿发回来了，就是案件 {mid} 里那份文件的第 2 版。请对照我们的第 1 版，"
            f"把他们改动的每一处都记到这个案件的问题清单上。")


def req_playbook(title, cp, mid, client):
    return (f"请对照 {client} 的合同审阅手册（在工作目录里）审一下 {cp} 发来的 {title}（案件 {mid}）。"
            f"逐条记下每条规则的审阅结论，并给这份合同定一个总体风险评级。")


def req_conflict(iid, p0, advs, dispute, lawyer):
    return (f"今天上午来了一个新案受理 {iid}：{p0}希望我们代理其与{advs}之间的{dispute}。请做一下利益冲突检索，"
            f"并按所里的规程处理。如果接案，承办律师是{lawyer}。")


NOTES = {"deleted": "对方删除了该条款。", "modified": "对方修改了该条款。", "added": "对方新增了该条款。"}


def note_deviation(rule):
    return f"不符合手册 {rule}。"


NOTE_REFER = "利益冲突检索未通过，详见已记录的检索结果。"

VALUE_NAMES = {"governing_law": "准据法", "agreement_date": "合同签订日期", "renewal_term": "续期期限",
               "renewal_notice": "不续期通知期"}
FLAG_NAMES = {"anti_assignment": "禁止转让", "change_of_control": "控制权变更", "non_compete": "竞业限制",
              "exclusivity": "排他性", "termination_for_convenience": "任意解除权", "cap_on_liability": "责任上限",
              "uncapped_liability": "无上限责任", "audit_rights": "审计权", "insurance": "保险",
              "most_favored_nation": "最惠待遇", "liquidated_damages": "违约金", "ip_ownership_assignment": "知识产权归属转让",
              "rofr_rofo_rofn": "优先权（ROFR/ROFO/ROFN）", "license_grant": "许可授予",
              "post_termination_services": "终止后义务", "minimum_commitment": "最低采购承诺"}
CLAUSE_TEXT = {
    "Agreement Date": "合同的签订日期。",
    "Effective Date": "合同生效的日期。",
    "Expiration Date": "合同初始期限届满的日期。",
    "Renewal Term": "初始期限届满后的续期期限，包括自动续期以及经事先通知的单方续期。",
    "Notice to Terminate Renewal": "阻止续期所需的通知期。",
    "Governing Law": "合同解释所适用的州或国家的法律。",
    "Most Favored Nation": "如第三方就合同所涉技术、货物或服务的许可或销售获得更优条件，买方有权享受同等条件。",
    "Non-Compete": "限制一方与对方竞争，或限制其在某一地域、业务或技术领域经营。",
    "Exclusivity": "与对方的排他性交易承诺，包括全部需求只向一方采购，或禁止向第三方许可、销售或与他方合作，合同期内或期满后均算。",
    "No-Solicit of Customers": "限制一方在合同期内或期满后与对方的客户或合作伙伴签约，或招揽其客户或合作伙伴。",
    "Competitive Restriction Exception": "上述竞业限制、排他性和不招揽客户条款的例外或豁免。",
    "No-Solicit of Employees": "限制一方在合同期内或期满后招揽或雇用对方的员工或外包人员。",
    "Non-Disparagement": "要求一方不得诋毁对方。",
    "Termination for Convenience": "一方无需理由即可解除合同，只需发出通知并等待通知期届满。",
    "ROFR/ROFO/ROFN": "授予一方就股权、技术、资产、产品或服务的购买、许可、营销或分销享有优先购买权、优先要约权或优先谈判权。",
    "Change of Control": "一方发生控制权变更（如合并、股权出售、转让全部或实质全部资产或业务、依法律规定转让）时，对方有权解除，或须取得对方同意或通知对方。",
    "Anti-Assignment": "合同转让给第三方须经对方同意或通知对方。",
    "Revenue/Profit Sharing": "一方须就技术、货物或服务与对方分享收入或利润。",
    "Price Restriction": "限制一方提高或降低技术、货物或服务的价格。",
    "Minimum Commitment": "一方在合同项下须向对方采购的最低订单量，或每一期间的最低金额或数量。",
    "Volume Restriction": "一方的使用量超过一定门槛时须加付费用或取得同意等。",
    "IP Ownership Assignment": "一方创造的知识产权依合同约定或在特定事件发生时归对方所有。",
    "Joint IP Ownership": "双方共同拥有或共享知识产权。",
    "License Grant": "一方向对方授予许可。",
    "Non-Transferable License": "限制一方将所获许可转让给第三方。",
    "Affiliate IP License-Licensor": "由许可方的关联公司授予的许可，或许可范围包括许可方关联公司的知识产权。",
    "Affiliate IP License-Licensee": "向被许可方（含分许可方）及其关联公司授予的许可。",
    "Unlimited/All-You-Can-Eat License": "授予企业级、不限量或无限制使用的许可。",
    "Irrevocable or Perpetual License": "不可撤销或永久的许可。",
    "Source Code Escrow": "一方须将源代码交第三方托管，在破产、无力偿债等事件发生时向对方交付。",
    "Post-Termination Services": "合同终止或期满后一方仍须履行的义务，包括过渡安排、付款、知识产权移交、业务收尾、最后一次采购等。",
    "Audit Rights": "一方有权审计对方的账簿、记录或经营场所，以核查合同履行情况。",
    "Uncapped Liability": "一方违约时的责任不设上限，包括仅对知识产权侵权、违反保密义务等特定违约不设上限。",
    "Cap on Liability": "为违约责任设定上限，包括对方提出索赔的期限或最高赔偿金额。",
    "Liquidated Damages": "违约时向一方支付约定的违约金，或合同终止时支付解约费。",
    "Warranty Duration": "对技术、产品或服务的缺陷或错误提供保证的期限。",
    "Insurance": "一方须为对方的利益投保并维持保险。",
    "Covenant Not to Sue": "限制一方质疑对方知识产权的有效性，或就与合同无关的事项对对方提出索赔。",
    "Third Party Beneficiary": "合同当事人以外的第三方是部分或全部条款的受益人，可向合同当事人主张权利。",
}

_DAYS, _MONTHS = "天", "个月"


def duration(canon):
    if canon == "none":
        return "无"
    n, unit = canon.split()
    return f"{n}{_DAYS if unit == 'days' else _MONTHS}"


PATHS = {"profile": "所内规程/合同档案字段.md", "filing": "所内规程/签署文件归档规程.md",
         "issues": "所内规程/案件问题清单指引.md", "conflicts": "所内规程/利益冲突检索规程.md",
         "clients": "客户", "playbook": "合同审阅手册.md"}


def handbook(flag_lines, cat_lines):
    fields = "\n".join(f"- `{k}`（{name}）：{text}" for k, name, text in flag_lines)
    cats = "\n".join(f"- **{c}**：{text}" for c, text in cat_lines)
    v = VALUE_NAMES
    return {
        PATHS["profile"]: f"""# 合同档案字段

文档系统里的每一份商事合同都有一份合同档案。档案字段沿用 CUAD 审阅分类中的条款类别，便于比较不同审阅人填写的档案。

只填被要求填写的字段。已经填好的字段，除非有人要求，不要改动。

## 取值字段

- `agreement_date`（{v['agreement_date']}）：合同中载明的合同日期，写成 YYYY-MM-DD。
- `governing_law`（{v['governing_law']}）：合同解释所适用的法律所属的州、省或国家。照合同原文的英文名称填写，例如 New York、England and Wales。
- `renewal_term`（{v['renewal_term']}）：初始期限届满后每一个续期期间的长度，包括自动续期以及经事先通知的单方续期。写数字加单位，例如 1 年、6 个月或 60 天。合同不续期的，填“无”。
- `renewal_notice`（{v['renewal_notice']}）：阻止续期所需的通知期，写法同上。合同没有约定这一通知期的，填“无”。

## 是否字段

合同中含有该类条款（不论针对哪一方）时填 yes，没有时填 no。

{fields}
""",
        PATHS["filing"]: f"""# 已签署协议的归档

签署件以扫描件或邮件附件的形式送达，进入文档系统后列为待归档文件。

1. 把已签署的协议归入我方客户名下、与该协议对应且仍在进行中的案件。案件说明写明了该案件涉及哪份协议或哪一相对方。不得归入已结案件。
2. 如果该案件里已有同一份协议的草稿，就把签署件作为这份草稿的下一个版本加进去，版本标签写“{LABELS['executed']}”，然后把这份文件标为已签署（executed），并填上签署日期。不要把签署件另行归档为单独的文件。
3. 否则，把签署件作为新文件归入该案件，并填写：
   - 文件类型：与协议种类相符的文档系统类型；
   - 相对方：协议中我方客户以外的另一方，从机构名录中选取；
   - 状态：已签署（executed）；
   - 签署日期：协议中写明的协议日期。
4. 其他待归档文件保持原样。
""",
        PATHS["issues"]: f"""# 案件问题清单

每个案件有一份问题清单，记对方在文件各版本之间所做的改动。

## 版本之间的改动

对方发回修订稿后，与我方上一版比对，对方每做一处改动就记一条问题：

- 条款分类：被改动的条款所属的条款分类（见下文清单）；
- 改动类型：added（新增：原先没有的条款）、deleted（删除：整条删去的条款）或 modified（修改：条款仍在，但条件变了）；
- 段落编号：比对结果为这处改动标出的新版段落编号；整段删去的，写它在旧版中的段落编号。

每处改动只记一次。没有改动的文字不要记。

## 按客户手册审阅

按客户手册审阅合同的结论不记在问题清单上，而是记在文档系统里这份合同的手册审阅中，做法见客户手册。

## 条款分类

条款分类沿用 CUAD 的英文名称。

{cats}
""",
        PATHS["conflicts"]: """# 新案受理的利益冲突检索

每一宗新案受理，在开展任何工作之前，都要先对照利益冲突登记簿进行检索。

1. 检索受理单上的每一方：拟代理的客户，以及每一个对方当事人。
2. 登记簿条目只有在与该方是同一法律实体时才算匹配：名称相同（大小写、标点和空格的差别不算），或仅是同一种公司形式的全称与简称之差（有限公司与有限责任公司；股份有限公司与股份公司），或是条目上列明的曾用名。公司形式不同（例如有限公司与股份有限公司），或名称中有一个词不同，即为不同实体。
3. 对方当事人的检索结果：
   - conflict（冲突）：它是本所的现有客户，或是现有客户的母公司或子公司；
   - potential（潜在冲突）：它是本所的前客户；
   - clear（无冲突）：其他情形。曾在其他案件中作为对方当事人，不构成冲突。
4. 拟代理客户的检索结果：
   - conflict（冲突）：它是一宗尚未结案的案件中的对方当事人；
   - clear（无冲突）：其他情形。
5. 为每一方记录结果，并写明结果所依据的登记簿条目。结果为 conflict 或 potential 的，给出构成该结果的条目：该方本身的客户条目；母公司或子公司的情形，同时给出关联公司的条目和现有客户的条目；拟代理客户的情形，给出它在未结案件中作为对方当事人的条目。结果为 clear 的不给条目。
6. 各方均为 clear 时，指定承办律师开立案件。否则把受理单连同一段简短说明转交负责利益冲突审查的合伙人，不开立案件。
""",
    }


RULE_TEXT = {
    "Non-Compete": "合同不得限制任何一方从事竞争（不得有竞业限制）。",
    "Exclusivity": "合同不得包含排他性交易承诺。",
    "Cap on Liability": "合同必须为违约责任设定上限。",
    "Uncapped Liability": "任何一方的责任都不得无上限，包括针对特定类型违约的责任。",
    "Anti-Assignment": "向第三方转让合同必须经同意或通知。",
    "Termination for Convenience": "必须允许一方经通知后无理由解除合同。",
    "Most Favored Nation": "合同不得包含最惠待遇条款。",
    "Liquidated Damages": "合同不得约定违约金或解约费。",
    "Change of Control": "控制权变更不得引发解除权，也不得要求取得同意或发出通知。",
    "ROFR/ROFO/ROFN": "合同不得授予优先购买权、优先要约权或优先谈判权。",
    "Audit Rights": "合同必须包含审计权条款。",
    "Insurance": "合同必须包含保险要求。",
    "IP Ownership Assignment": "合同不得转让知识产权的所有权。",
    "Minimum Commitment": "合同不得包含最低采购量或最低交易量承诺。",
    "Covenant Not to Sue": "合同不得包含不起诉承诺。",
}
JURIS = {"New York": "纽约州", "Delaware": "特拉华州", "California": "加利福尼亚州", "Texas": "得克萨斯州",
         "England and Wales": "英格兰和威尔士", "Illinois": "伊利诺伊州", "Florida": "佛罗里达州"}


def gov_rule(names):
    return f"合同必须适用{'或'.join(names)}的法律。"


def notice_rule(n):
    return f"合同如会续期，阻止续期所需的通知期不得超过 {n} 天。"


RISK = {"high": "高", "medium": "中", "low": "低"}


def _spaced(name):
    """西文名字两边留空格，中文名字不留。"""
    return f" {name} " if name[:1].isascii() else name


def playbook(client, rows, n_medium, lawyer):
    table = "\n".join(f"| {r} | {text} | {clause} | {risk} |" for r, text, clause, risk in rows)
    return f"""# {client}：商事合同审阅手册

负责人：{lawyer}。我们为{_spaced(client)}审阅的所有商事合同都适用本手册。

## 规则

| 规则 | 要求 | 条款分类 | 不满足时的风险 |
| --- | --- | --- | --- |
{table}

## 总体评级

- 高：有任何一项高风险偏离，或有 {n_medium} 项及以上中风险偏离。
- 中：不属于上述情形，但有任何一项中风险偏离。
- 低：不属于上述情形，但有任何一项低风险偏离。
- 标准：没有任何偏离。

## 记录审阅结果

按{_spaced(client)}的手册为这份合同开一次手册审阅。表中每条规则都记一条评估：规则编号、条款分类，以及 met（满足）或 deviation（偏离）；偏离的，写上表中为该规则定的风险。然后按上文的规则给合同定总体审阅评级。
"""


def dated(d, text):
    return f"今天是 {d.year} 年 {d.month} 月 {d.day} 日（周{'一二三四五六日'[d.weekday()]}）。{text}"
