"""People Ops 세계의 한국어 텍스트. 인터페이스와 규칙은 en.py 참고. 키는 바꾸지 않고 값만 쓴다."""

CODE = "ko"

# (성, 로마자), (이름, 로마자, 성별)
LAST = [("김", "kim"), ("이", "lee"), ("박", "park"), ("최", "choi"), ("정", "jung"), ("강", "kang"), ("조", "cho"),
        ("윤", "yoon"), ("장", "jang"), ("임", "lim"), ("한", "han"), ("오", "oh"), ("서", "seo"), ("신", "shin"),
        ("권", "kwon"), ("황", "hwang"), ("안", "ahn"), ("송", "song"), ("류", "ryu"), ("전", "jeon"), ("홍", "hong"),
        ("고", "ko"), ("문", "moon"), ("양", "yang"), ("손", "son"), ("배", "bae"), ("백", "baek"), ("허", "heo"),
        ("남", "nam"), ("노", "noh"), ("하", "ha"), ("곽", "kwak"), ("성", "sung"), ("차", "cha"), ("주", "joo"),
        ("우", "woo"), ("구", "koo"), ("민", "min"), ("유", "yoo"), ("나", "na"), ("진", "jin"), ("지", "ji"),
        ("엄", "eom"), ("채", "chae"), ("원", "won")]
FIRST = [("민준", "minjun", "m"), ("서준", "seojun", "m"), ("도윤", "doyun", "m"), ("예준", "yejun", "m"),
         ("시우", "siwoo", "m"), ("하준", "hajun", "m"), ("지호", "jiho", "m"), ("준서", "junseo", "m"),
         ("현우", "hyunwoo", "m"), ("성민", "sungmin", "m"), ("동현", "donghyun", "m"), ("재원", "jaewon", "m"),
         ("승현", "seunghyun", "m"), ("태민", "taemin", "m"), ("영수", "youngsoo", "m"), ("상훈", "sanghoon", "m"),
         ("정호", "jungho", "m"), ("우진", "woojin", "m"), ("건우", "geonwoo", "m"), ("진혁", "jinhyuk", "m"),
         ("민혁", "minhyuk", "m"), ("준영", "junyoung", "m"), ("성호", "sungho", "m"), ("동욱", "dongwook", "m"),
         ("재민", "jaemin", "m"), ("경민", "kyungmin", "m"),
         ("서연", "seoyeon", "f"), ("서윤", "seoyun", "f"), ("지우", "jiwoo", "f"), ("하은", "haeun", "f"),
         ("민서", "minseo", "f"), ("지민", "jimin", "f"), ("수빈", "subin", "f"), ("예은", "yeeun", "f"),
         ("지영", "jiyoung", "f"), ("은지", "eunji", "f"), ("혜진", "hyejin", "f"), ("수진", "sujin", "f"),
         ("미영", "miyoung", "f"), ("유진", "yujin", "f"), ("다은", "daeun", "f"), ("소연", "soyeon", "f"),
         ("나연", "nayeon", "f"), ("은비", "eunbi", "f"), ("채원", "chaewon", "f"), ("윤아", "yoona", "f"),
         ("지현", "jihyun", "f"), ("하린", "harin", "f"), ("예린", "yerin", "f"), ("수아", "sua", "f"),
         ("민지", "minji", "f"), ("보람", "boram", "f")]


def person(rng):
    family, family_r = rng.choice(LAST)
    given, given_r, gender = rng.choice(FIRST)
    name = family + given
    return {"name": name, "gender": gender, "email": f"{given_r}.{family_r}", "ref": f"{name} 님", "sign": name}


def honor(name):
    return f"{name} 님"


def join(names):
    return "과 ".join(names)  # 높인 이름은 모두 「님」(받침 있음)으로 끝나므로 「과」


def slug(name):
    return name.replace(" ", "")


WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"]


def long_date(day, weekday=True):
    text = f"{day.year}년 {day.month}월 {day.day}일"
    return f"{text}({WEEKDAYS[day.weekday()]})" if weekday else text


def short_date(day):
    return f"{day.month}월 {day.day}일({WEEKDAYS[day.weekday()]})"


DEPT = {"Executive": "대표이사실", "Engineering": "엔지니어링본부", "Finance": "재무본부", "Sales": "영업본부",
        "Customer Support": "고객지원본부", "Warehouse Operations": "물류운영본부", "People": "인사본부",
        "Marketing": "마케팅본부"}

TITLE = {
    "Chief Executive Officer": "대표이사(CEO)",
    "Director of Engineering": "엔지니어링 본부장", "Engineering Manager": "엔지니어링 매니저",
    "Software Engineer": "소프트웨어 엔지니어", "Senior Software Engineer": "시니어 소프트웨어 엔지니어",
    "Data Engineer": "데이터 엔지니어", "QA Engineer": "QA 엔지니어", "Software Engineer II": "소프트웨어 엔지니어 II",
    "Senior Data Engineer": "시니어 데이터 엔지니어", "IT Support Technician": "IT 지원 담당",
    "Controller": "재무 본부장", "Accounting Manager": "회계 매니저", "Accountant": "회계 담당",
    "Senior Accountant": "선임 회계 담당", "Payroll Specialist": "급여 담당", "Financial Analyst": "재무 분석가",
    "VP of Sales": "영업 부사장", "Sales Manager": "영업 매니저", "Inside Sales Representative": "인사이드 세일즈 담당",
    "Sales Development Representative": "세일즈 개발 담당(SDR)",
    "Director of Customer Support": "고객지원 본부장", "Support Manager": "고객지원 매니저",
    "Support Specialist": "고객지원 담당", "Senior Support Specialist": "선임 고객지원 담당",
    "Customer Support Specialist": "고객지원 전문가",
    "Director of Operations": "운영 본부장", "Warehouse Manager": "물류센터 매니저", "Warehouse Associate": "물류센터 사원",
    "Forklift Operator": "지게차 운전원", "Shipping Clerk": "출고 담당", "Shift Lead": "근무조 조장",
    "Delivery Driver": "배송 기사",
    "Head of People": "인사 총괄", "HR Manager": "인사 매니저", "HR Business Partner": "HR 비즈니스 파트너",
    "Recruiter": "채용 담당", "HR Coordinator": "인사 코디네이터",
    "Director of Marketing": "마케팅 본부장", "Marketing Manager": "마케팅 매니저", "Marketing Specialist": "마케팅 담당",
    "Content Strategist": "콘텐츠 전략가"}

COMPETENCY = {
    "Safety awareness": "안전 의식", "Reliability": "신뢰성", "Teamwork": "팀워크", "Problem solving": "문제 해결",
    "Customer empathy": "고객 공감", "Written communication": "서면 커뮤니케이션", "Troubleshooting": "문제 진단",
    "Ownership": "주인의식", "Technical accounting": "회계 전문성", "Attention to detail": "꼼꼼함",
    "Communication": "커뮤니케이션", "Judgment": "판단력", "Technical depth": "기술적 깊이", "Collaboration": "협업",
    "Customer service": "고객 응대", "Time management": "시간 관리", "Payroll knowledge": "급여 실무 지식",
    "Confidentiality": "기밀 유지", "Resilience": "회복탄력성", "Coachability": "피드백 수용력", "Organization": "체계성",
    "Data modeling": "데이터 모델링", "Creativity": "창의성", "Analytics": "분석력"}

KNOCKOUT = {
    "Can you lift up to 50 pounds?": "최대 50파운드(약 23kg)의 물건을 들 수 있습니까?",
    "Can you work weekend shifts?": "주말 근무조에 근무할 수 있습니까?",
    "Are you available for shifts between 07:00 and 19:00 Central time?": "미국 중부 시간 07:00~19:00 사이의 근무조에 근무할 수 있습니까?",
    "Do you have a clean driving record for the last 3 years?": "최근 3년간 무사고·무위반 운전 기록을 가지고 있습니까?",
    "Can you be on call one weekend a month?": "한 달에 한 번 주말 온콜 근무가 가능합니까?",
    "Are you comfortable making 60 outbound calls a day?": "하루 60건의 아웃바운드 콜을 소화할 수 있습니까?"}

HEADLINE = {
    "Warehouse associate": "물류센터 사원", "Order picker": "피킹 사원", "Forklift operator": "지게차 운전원",
    "Inventory clerk": "재고 관리 담당", "Customer support specialist": "고객지원 전문가", "Help desk agent": "헬프데스크 상담원",
    "Customer service representative": "고객 서비스 상담원", "Senior accountant": "선임 회계 담당", "Staff accountant": "회계 담당",
    "Accounting analyst": "회계 분석가", "Software engineer": "소프트웨어 엔지니어", "Backend engineer": "백엔드 엔지니어",
    "Full-stack developer": "풀스택 개발자", "Delivery driver": "배송 기사", "Truck driver": "트럭 운전기사",
    "Route driver": "노선 배송 기사", "Payroll specialist": "급여 담당", "Payroll administrator": "급여 관리자",
    "Payroll coordinator": "급여 코디네이터", "IT support technician": "IT 지원 담당",
    "Desktop support specialist": "데스크톱 지원 담당", "Help desk technician": "헬프데스크 기술자",
    "Sales development representative": "세일즈 개발 담당", "Inside sales representative": "인사이드 세일즈 담당",
    "Business development rep": "사업 개발 담당", "Data engineer": "데이터 엔지니어", "Analytics engineer": "애널리틱스 엔지니어",
    "Data platform engineer": "데이터 플랫폼 엔지니어", "Marketing specialist": "마케팅 담당",
    "Digital marketing coordinator": "디지털 마케팅 담당", "Content marketer": "콘텐츠 마케터"}

SKILL = {
    "inventory": "재고 관리", "forklift": "지게차", "picking": "피킹", "shipping": "출고", "RF scanner": "RF 스캐너",
    "Zendesk": "Zendesk", "live chat": "라이브 채팅", "phone support": "전화 상담", "returns": "반품 처리",
    "GAAP": "GAAP", "month-end close": "월말 결산", "reconciliations": "계정 대사", "NetSuite": "NetSuite", "Python": "Python",
    "Go": "Go", "PostgreSQL": "PostgreSQL", "distributed systems": "분산 시스템", "route planning": "배송 경로 계획",
    "DOT compliance": "DOT 규정 준수", "box truck": "탑차", "tractor-trailer": "트랙터 트레일러", "ADP": "ADP",
    "multi-state payroll": "여러 주 급여 처리", "garnishments": "급여 압류 처리", "year-end W-2": "연말 W-2 발급",
    "Windows": "Windows", "macOS": "macOS", "Active Directory": "Active Directory", "hardware repair": "하드웨어 수리",
    "cold calling": "콜드콜", "Salesforce": "Salesforce", "prospecting": "잠재 고객 발굴", "email sequences": "이메일 시퀀스",
    "SQL": "SQL", "dbt": "dbt", "Spark": "Spark", "Airflow": "Airflow", "SEO": "SEO", "email marketing": "이메일 마케팅",
    "Google Analytics": "Google Analytics", "copywriting": "카피라이팅"}

SEAT = {"Hiring manager": "채용 책임자", "Functional interviewer": "직무 면접관",
        "Cross-functional interviewer": "타 부서 면접관", "Interviewer": "면접관 {k}"}

EVENT = {"Team sync": "팀 주간 회의", "1:1": "1:1 면담", "Planning": "기획 회의", "Vendor call": "협력사 통화",
         "Project review": "프로젝트 리뷰", "Focus time": "집중 근무 시간", "Training": "교육", "Customer call": "고객 통화",
         "Budget review": "예산 검토", "Standup": "데일리 스탠드업"}

LABELS = {"out_of_office": "부재({type})",
          "leave_types": {"vacation": "연차", "sick": "병가", "bereavement": "경조 휴가", "jury-duty": "배심원 휴가",
                          "parental": "육아 휴가"},
          "interview": "{kind}: {name}",
          "interview_kinds": {"panel": "패널 면접", "phone-screen": "전화 면접"}}

PAY_NOTE = {"BONUS-PROD": "주간 생산성 보너스", "BONUS-SPOT": "스폿 포상금"}

LEAVE_REASON = {
    "vacation": ["가족 여행", "부모님 댁 방문", "이사", "친구 결혼식", "연휴 여행", "아이 방학", "바다 여행", "개인 사정"],
    "sick": ["병원 진료", "독감", "치과 수술", "수술 후 경과 확인", "몸살"],
    "jury-duty": ["배심원 소환장 수령(사본은 인사본부에 제출)", "배심원으로 소환됨"],
}

RATING = {4: "기대 이상", 3: "기대 충족", 2: "일부 충족", 1: "미충족"}
REC = {"strong-hire": "강력 채용 추천", "hire": "채용 추천", "no-hire": "채용 비추천", "strong-no-hire": "강력 채용 반대"}
COMMENT = {4: ["이 부분은 기준을 확실히 넘어섭니다.", "이 질문에 대해 들어 본 답변 중 손꼽을 만큼 좋았습니다.",
               "매우 우수했고 구체적인 사례를 들었습니다."],
           3: ["탄탄했고 사례도 좋았습니다.", "별다른 유도 없이 기준을 충족했습니다.", "좋았고 우려되는 점은 없습니다."],
           2: ["상당히 많은 유도가 필요했습니다.", "부족한 부분이 있고 답변이 일반론에 머물렀습니다.",
               "좋은 부분과 부족한 부분이 섞여 있었습니다."],
           1: ["실제로 효과가 있었던 사례를 들지 못했습니다.", "직무에 필요한 수준에 크게 못 미칩니다.", "전반적으로 어려워했습니다."]}


def note(style, x):
    lines = []
    if style == 0:
        lines += [f"# 패널 면접 메모: {x.cand}", "", f"면접관: {x.who}", f"날짜: {x.day_long}", "", "평가", ""]
        lines += [f"- {c}: {n}({w}). {t}" for c, n, w, t in x.rows]
        lines += ["", f"추천 의견: {x.rec}"]
    elif style == 1:
        lines += [f"{x.cand} - 패널 면접, {x.day_short}", f"{x.who} 메모", ""]
        lines += [f"{c} — {w}. {t}" for c, n, w, t in x.rows]
        lines += ["", f"종합 의견: {x.rec}."]
    else:
        lines += [f"## {x.cand} — 패널 면접({x.day_long})", f"_면접관: {x.who}_", "",
                  "| 평가 항목 | 평가 | 메모 |", "| --- | --- | --- |"]
        lines += [f"| {c} | {n} – {w} | {t} |" for c, n, w, t in x.rows]
        lines += ["", f"**추천 의견:** {x.rec}"]
    return "\n".join(lines) + "\n"


# 말하는 사람의 성별에 따라 달라지는 호칭은 「남성 화자|여성 화자」로 쓴다.
BEREAVE = {"wife": ("아내", "f"), "husband": ("남편", "m"), "partner": ("사실혼 배우자", "m"), "son": ("아들", "m"),
           "daughter": ("딸", "f"), "mother": ("어머니", "f"), "father": ("아버지", "m"), "brother": ("형|오빠", "m"),
           "sister": ("누나|언니", "f"), "grandmother": ("할머니", "f"), "grandfather": ("할아버지", "m"),
           "grandson": ("손자", "m"), "granddaughter": ("손녀", "f"), "mother-in-law": ("장모님|시어머니", "f"),
           "father-in-law": ("장인어른|시아버지", "m"), "sister-in-law": ("처제|시누이", "f"),
           "brother-in-law": ("처남|시동생", "m"), "aunt": ("이모", "f"), "uncle": ("삼촌", "m"),
           "niece": ("조카딸", "f"), "nephew": ("조카", "m"), "cousin": ("사촌 동생", "f")}
_ELDERS = {"어머니", "아버지", "형", "오빠", "누나", "언니", "할머니", "할아버지", "장모님", "시어머니", "장인어른", "시아버지",
           "이모", "삼촌"}


def _died(x):
    forms = x.rel.split("|")
    rel = forms[0] if len(forms) == 1 else x.g(forms[0], forms[1])
    if rel in _ELDERS:
        return f"{rel}께서 돌아가셨습니다"
    last = rel[-1]
    subject = "이" if "가" <= last <= "힣" and (ord(last) - 0xAC00) % 28 else "가"
    return f"{rel}{subject} 세상을 떠났습니다"


CASE = {
    "accrual": lambda x: ("연차 일수 문의", ["지금 1년에 연차가 며칠씩 생기나요? 중간에 한 번 늘어난 것 같아서요.",
                                       "간단히 여쭤봅니다. 현재 제 연간 연차 일수가 며칠인가요?"]),
    "intro-end": lambda x: ("수습 기간 문의", [f"저는 {x.hire}에 입사했습니다. 수습 기간의 마지막 날이 언제인가요? 수습 기간이 끝나면 여행을 예약하려고 합니다."]),
    "bereavement": lambda x: ("경조 휴가 문의", [f"주말에 {_died(x)}. 경조 휴가를 며칠 쓸 수 있나요?"]),
    "parental-birth": lambda x: ("육아 휴가 문의", [f"임신 중이고 출산 예정일은 {x.due}입니다. 유급 육아 휴가를 얼마나 받을 수 있나요?"]),
    "parental-partner": lambda x: ("육아 휴가 문의", [f"아내의 출산 예정일이 {x.due}입니다. 유급 육아 휴가는 몇 주 받을 수 있나요?"]),
    "parental-adopt": lambda x: ("육아 휴가 문의", [f"입양을 진행 중이고 아이를 데려오는 날은 {x.due}입니다. 육아 휴가를 얼마나 받을 수 있나요?"]),
    "jury": lambda x: ("배심원 휴가 문의", ["다음 달 배심원 소환장을 받았습니다. 올해 유급 배심원 휴가가 며칠 남았나요?"]),
    "tuition": lambda x: ("학비 지원 문의", ["올해 학비 지원을 얼마나 더 받을 수 있나요? 봄 학기 강좌를 신청하려고 합니다."]),
    "sick-balance": lambda x: ("병가 잔여 일수", ["병가가 며칠 남았나요?"]),
}
ESCALATION = {
    "employee-relations": [("근무 편의 요청", "허리 질환이 있어서 의사가 높이 조절 책상을 쓰고 무거운 물건을 드는 시간을 줄이라고 했습니다. "
                                         "누구와 상의해야 하고 어떤 서류를 내야 하나요?"),
                           ("상사 관련 문제", "제 상사가 팀원들 앞에서 계속 제 억양을 두고 말을 합니다. 정식으로 신고하고 싶습니다.")],
    "payroll": [("급여 누락", "지난 급여에서 토요일에 일한 6시간이 빠졌습니다. 정정해 주실 수 있나요?"),
                ("W-2 재발급", "2026년 W-2를 한 부 더 받고 싶습니다. 우편으로 받은 것을 찾을 수가 없어요.")],
    "benefits": [("신생아 보험 추가", "지난주에 아들이 태어나서 제 의료보험과 치과보험에 추가하고 싶습니다."),
                 ("401(k) 변경", "401(k) 납입액을 바꾸고 교정 치료가 포함된 치과 플랜으로 변경하고 싶습니다.")],
}
OLD_CASE = ("공휴일 문의", "안녕하세요, 올해 대통령의 날은 유급 휴일인가요?")


def case_body(question, x):
    return f"안녕하세요.\n\n{question}\n\n감사합니다.\n{x.sign} 드림"


MEETING = {"hr-orientation": lambda ref: "인사 오리엔테이션",
           "manager-1on1": lambda ref: f"{ref}과 1:1 면담",
           "buddy-intro": lambda ref: f"버디 소개: {ref}"}

HANDBOOK_FOLDER = "사내규정"
NOTES_FOLDER = "면접메모"
HANDBOOK_FILE = {"benefits-summary": "복리후생_요약.md",
                 "hiring-and-interview-policy": "채용_및_면접_규정.md",
                 "hr-help-desk-guide": "인사_헬프데스크_가이드.md",
                 "leave-and-holiday-policy": "휴가_및_휴일_규정.md",
                 "offboarding-checklist": "퇴사_체크리스트.md",
                 "onboarding-checklist": "입사_체크리스트.md",
                 "timekeeping-and-pay-policy": "근태_초과근무_급여_규정.md"}
DESK_EXAMPLES = ("18일", "4주", "1250.00달러")
YES_NO = ("예", "아니요")

REQUEST = {
    "panel-schedule": [
        lambda x: f"{x.title} 채용({x.req}) 건으로 {x.who}의 패널 면접 일정을 잡아 주시겠어요? "
                  f"{'두 분 모두' if x.n > 1 else '후보자분이'} 일정 조율 링크로 가능한 시간을 이미 보내 주셨어요. 오늘은 {x.today}입니다.",
        lambda x: f"{x.who}의 대면 패널 면접 일정을 잡아 주세요. 직무는 {x.title}, 채용 공고 번호는 {x.req}입니다. "
                  f"가능한 시간은 시스템에 들어가 있습니다. 오늘은 {x.today}입니다.",
        lambda x: f"{x.who}이 {x.req}({x.title}) 패널 면접 단계로 넘어왔습니다. {'각각 ' if x.n > 1 else ''}면접 일정 좀 "
                  f"잡아 주시겠어요? 오늘은 {x.today}입니다.",
    ],
    "screening": [
        lambda x: f"{x.title} 포지션({x.req})에 새로 들어온 지원서를 검토해 주시겠어요? 요건을 충족하는 분은 전화 면접으로 진행하고, "
                  f"나머지는 불합격 처리해 주세요. 오늘은 {x.today}입니다.",
        lambda x: f"{x.req}({x.title})에 신규 지원자가 여러 명 들어왔습니다. 서류 심사 부탁드립니다. 자격이 되는 분은 전화 면접으로, "
                  f"그렇지 않은 분은 불합격 처리해 주세요. 오늘은 {x.today}입니다.",
        lambda x: f"{x.req}({x.title}) 채용 담당자입니다. 이번에 지원한 분들 전원 1차 심사를 해서, 요건을 충족하는 분은 전화 면접으로 "
                  f"올리고 충족하지 못하는 분은 불합격 처리해 주시겠어요? 오늘은 {x.today}입니다.",
    ],
    "sourcing": [
        lambda x: f"{x.title} 포지션({x.req})에 후보자가 부족합니다. 인재풀에서 적합한 분들을 찾아서 연락해 주시겠어요? "
                  f"오늘은 {x.today}입니다.",
        lambda x: f"인재풀에서 {x.req}({x.title}) 후보자를 소싱하고, 해당하는 분들께 아웃리치 메일을 보내 주세요. 오늘은 {x.today}입니다.",
        lambda x: f"{x.title} 포지션({x.req})에 맞는 후보자를 인재풀에서 몇 명 뽑아서 연락해 주실 수 있을까요? 오늘은 {x.today}입니다.",
    ],
    "debrief": [
        lambda x: f"{x.cand}({x.title}, {x.req})의 패널 면접이 끝났고, 면접관들이 메모를 보내 줬어요. '{x.folder}' 폴더에 있습니다. "
                  f"평가표를 시스템에 입력하고 {x.ref}을 알맞은 단계로 옮겨 주시겠어요? 오늘은 {x.today}입니다.",
        lambda x: f"{x.req} {x.cand}의 패널 면접 평가를 마무리해 주세요. 평가표를 직접 입력하지 않은 면접관들의 메모는 "
                  f"'{x.folder}' 폴더에 있습니다. 오늘은 {x.today}입니다.",
    ],
    "leave-requests": [
        lambda x: f"{x.dept}의 승인 대기 중인 휴가·병가 신청을 검토해서 건별로 승인하거나 반려해 주시겠어요? 오늘은 {x.today}입니다.",
        lambda x: f"{x.dept}에 쌓여 있는 승인 대기 휴가·병가 신청을 처리해 주세요. 오늘은 {x.today}입니다.",
        lambda x: f"{x.dept}의 미처리 휴가·병가 신청을 오늘 중으로 결정해야 합니다. 하나씩 처리해 주실 수 있을까요? 오늘은 {x.today}입니다.",
    ],
    "policy-question": [
        lambda x: f"인사 문의 대기열에 아직 답변하지 않은 질문이 몇 건 있습니다. 답변해 주시겠어요? 오늘은 {x.today}입니다.",
        lambda x: f"미결 인사 문의를 처리해 주세요. 규정에 답이 있는 건은 답변 부탁드립니다. 오늘은 {x.today}입니다.",
        lambda x: f"직원들이 올린 인사 문의 중 미결 건을 오늘 다 정리해 주실 수 있을까요? 오늘은 {x.today}입니다.",
    ],
    "timesheet-review": [
        lambda x: f"{x.dept}의 {x.end} 마감 급여 기간 근태표가 모두 제출됐습니다. 검토하고 승인해 주시겠어요? 오늘은 {x.today}입니다.",
        lambda x: f"{x.dept}에서 제출한 {x.start_iso}~{x.end_iso} 근태표를 검토하고, 검토 결과에 따라 필요한 처리도 해 주세요. "
                  f"오늘은 {x.today}입니다.",
    ],
    "overtime-pay": [
        lambda x: f"{x.start_iso}~{x.end_iso} 급여가 이번 주에 마감됩니다. {x.dept}의 승인된 근태표로 초과근무 수당을 계산해서 "
                  f"급여 대장에 추가해 주시겠어요? 오늘은 {x.today}입니다.",
        lambda x: f"{x.end}에 끝나는 급여 기간의 {x.dept} 초과근무 수당을 계산해서 급여 초안에 반영해 주세요. 오늘은 {x.today}입니다.",
    ],
    "onboarding": [
        lambda x: f"{x.name}이 {x.start}에 {x.dept}에 입사합니다. 직무는 {'신임 ' if x.lead else ''}{x.title}입니다. "
                  f"입사 체크리스트를 진행해 주시겠어요? 오늘은 {x.today}입니다.",
        lambda x: f"신규 입사자 안내입니다: {x.name}, {x.title}, {x.dept}, 첫 출근일 {x.start_short}"
                  f"{' (전면 재택근무)' if x.remote else ''}. 입사 체크리스트 항목을 모두 처리해 주세요. 오늘은 {x.today}입니다.",
    ],
    "offboarding-discharge": [
        lambda x: f"{x.dept} {x.name}이 오늘 업무 종료 시점부로 해고되어 오늘이 마지막 근무일입니다. 퇴사 처리를 해 주시겠어요? "
                  f"오늘은 {x.today}입니다.",
        lambda x: f"{x.name}({x.dept})의 해고는 오늘 업무 종료 시점부로 효력이 발생하며, 오늘이 마지막 근무일입니다. 퇴사 절차를 "
                  f"진행해 주세요. 오늘은 {x.today}입니다.",
    ],
    "offboarding-resign": [
        lambda x: f"{x.dept} {x.name}이 사직합니다. {x.notice}에 사직 의사를 밝혔고, 마지막 근무일은 {x.last}입니다. "
                  f"퇴사 처리를 부탁드립니다. 오늘은 {x.today}입니다.",
        lambda x: f"사직 건 처리 부탁드립니다: {x.name}, {x.dept}. 사직서 제출일 {x.notice}, 마지막 근무일 {x.last_short}. "
                  f"퇴사 처리를 진행해 주시겠어요? 오늘은 {x.today}입니다.",
    ],
}
