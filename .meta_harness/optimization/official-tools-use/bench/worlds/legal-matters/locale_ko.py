"""한국어: 서울 법무법인의 사람, 문서, 요청문. 이름은 locale_en.py와 하나씩 대응한다.

영문 회사명 뒤에는 받침에 따라 조사가 바뀌므로 '측', '(상대방: …)', '및'처럼 조사가 붙지 않는 꼴로 쓴다.
"""

FIRM = {"name": "법무법인 서담", "office": "서울"}
LAWYERS = [("L-01", "김지현", "파트너"), ("L-02", "박성호", "파트너(이해충돌 담당)"), ("L-03", "이수진", "시니어 어소시에이트"),
           ("L-04", "정민준", "어소시에이트"), ("L-05", "최유나", "어소시에이트"), ("L-06", "윤태호", "패럴리걸")]

STEMS = ["한빛", "새솔", "다온", "누리", "가람", "해밀", "미르", "라온", "보람", "슬기", "아라", "온새", "청솔", "늘봄",
         "마루", "별빛", "단비", "은솔", "하랑", "도담", "이룸", "나래", "초롱", "푸름", "소담", "여울", "바름", "솔빛"]
INDUSTRIES = ["물류", "데이터", "푸드", "바이오", "해운", "미디어", "에너지", "로보틱스", "소프트", "캐피탈", "헬스케어", "소재",
              "섬유", "제약", "네트웍스", "디바이스", "광업", "리테일", "랩스", "시스템즈", "마린", "항공", "양조", "세라믹"]
SUFFIXES = {"jusik": ["주식회사", "(주)", "㈜"], "yuhan": ["유한회사", "(유)"]}
POSITIONS = ["pre", "post"]


def company(co, form=0):
    sfx = SUFFIXES[co["code"]][form]
    gap = " " if form == 0 else ""
    return f"{sfx}{gap}{co['stem']}{co['ind']}" if co["pos"] == "pre" else f"{co['stem']}{co['ind']}{gap}{sfx}"


def variants(co):
    return [company(co, i) for i in range(1, len(SUFFIXES[co["code"]]))]


def short(co):
    return f"{co['stem']}{co['ind']}"


TOPICS = ["일반 기업자문", "소프트웨어 라이선스", "노무 자문", "사무실 임대차 갱신", "공급업체 분쟁", "개인정보 보호 검토",
          "상표 관리", "금융 계약서 검토"]
DISPUTES = [(d, d) for d in ["공급계약 분쟁", "미지급 라이선스료 청구", "유통계약 분쟁", "보증 위반 청구",
                             "해지된 용역계약 관련 분쟁", "비밀정보 유용 관련 청구"]]
DOC_TYPE = {"Affiliate Agreement": "제휴 마케팅 계약", "Agency Agreement": "대리점 계약", "Co-Branding Agreement": "공동 브랜드 계약",
            "Collaboration Agreement": "협업 계약", "Consulting Agreement": "컨설팅 계약", "Development Agreement": "개발 계약",
            "Distribution Agreement": "유통 계약", "Endorsement Agreement": "광고 모델 계약", "Franchise Agreement": "가맹 계약",
            "Hosting Agreement": "호스팅 계약", "IP Agreement": "지식재산권 계약", "Joint Venture Agreement": "합작투자 계약",
            "License Agreement": "라이선스 계약", "Maintenance Agreement": "유지보수 계약",
            "Manufacturing Agreement": "제조위탁 계약", "Marketing Agreement": "마케팅 계약",
            "Non-Compete Agreement": "경업금지 약정", "Outsourcing Agreement": "아웃소싱 계약", "Promotion Agreement": "판촉 계약",
            "Reseller Agreement": "재판매 계약", "Services Agreement": "용역 계약", "Sponsorship Agreement": "후원 계약",
            "Strategic Alliance Agreement": "전략적 제휴 계약", "Supply Agreement": "공급 계약",
            "Transportation Agreement": "운송 계약"}


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " 및 " + items[-1]


LABELS = {"executed": "서명본", "draft": "3차 초안", "received": "수신본", "ours": "당사 초안", "cp_paper": "상대방 초안"}


def markup_label(s):
    return f"{s} 수정본"


def scan_title(title):
    return f"{title} (서명본 스캔)"


def from_email(org):
    return f"이메일 첨부(발신: {org})"


def m_background(s, topic, name):
    return f"{s} – {topic}", f"{topic}(의뢰인: {name})."


def m_advice(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]}", f"{DOC_TYPE[doc_type]} 관련 자문(상대방: {cp})."


def m_closed_dispute(s, year, cp):
    return f"{s} – 이전 분쟁", f"{year}년 대금 지급 분쟁 자문(상대방: {cp}). 종결."


def m_signing(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]}", f"{DOC_TYPE[doc_type]} 협상 및 체결(상대방: {cp})."


def m_ongoing(s, topic, client):
    return f"{s} – {topic}", f"상시 자문(의뢰인: {client})."


def m_negotiation(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]} 협상", f"{DOC_TYPE[doc_type]} 협상(상대방: {cp})."


def m_review(s, doc_type, cp, client):
    return f"{s} – {DOC_TYPE[doc_type]} 검토", f"{DOC_TYPE[doc_type]} 검토(의뢰인: {client}, 상대방: {cp})."


def m_client(s, topic, name):
    return f"{s} – {topic}", f"자문(의뢰인: {name})."


CLOSED_MATTER = "종결된 사건."


def relationship(rel, parent):
    return f"{parent}의 {'자회사' if rel == 'subsidiary' else '모회사'}"


def intake_desc(p0, advs, dispute):
    return f"{p0}에서 {advs} 측을 상대로 한 {dispute} 사건의 대리를 의뢰함."


def req_extraction(title, p0, p1, mid, values, flags):
    return (f"{p0} 및 {p1} 간 {title}의 계약 프로필을 채워 주시겠어요? 사건 {mid}에 있습니다. "
            f"{join(values)} 항목과 함께 {join(flags)} 여부를 입력해 주세요. 나머지 프로필 항목은 그대로 두시면 됩니다.")


def req_filing(title, cp, client):
    return (f"{cp} 측과 체결한 {title} 서명본이 돌아와서 문서관리시스템의 미등록 문서에 들어와 있습니다. "
            f"저희 의뢰인은 {client}입니다. 제대로 등록해 주실 수 있을까요?")


def req_compare(cp, title, mid):
    return (f"{cp} 측에서 {title} 수정본을 보내왔습니다. 사건 {mid}에 있는 문서의 2차 버전입니다. "
            f"저희 1차 버전과 비교해서 상대방이 바꾼 부분을 하나씩 사건 쟁점 목록에 올려 주세요.")


def req_playbook(title, cp, mid, client):
    return (f"{cp} 측에서 보낸 {title}(사건 {mid}) 건을 {client}의 계약 검토 플레이북(작업 폴더에 있음)에 비추어 "
            f"검토해 주세요. 규칙마다 평가를 기록하고, 계약 전체의 위험 등급도 매겨 주세요.")


def req_conflict(iid, p0, advs, dispute, lawyer):
    return (f"오늘 아침 신규 수임 의뢰가 접수되었습니다({iid}). {p0}에서 {advs} 측을 상대로 한 {dispute} 사건을 맡아 "
            f"달라고 합니다. 이해충돌 검토를 진행하고 내부 절차에 따라 처리해 주세요. 수임하게 되면 담당 변호사는 "
            f"{lawyer} 변호사님입니다.")


NOTES = {"deleted": "상대방 수정본에서 삭제됨.", "modified": "상대방 수정본에서 변경됨.", "added": "상대방 수정본에서 추가됨."}


def note_deviation(rule):
    return f"플레이북 {rule} 미충족."


NOTE_REFER = "이해충돌 검토 결과 문제가 있습니다. 기록된 결과를 확인해 주세요."

VALUE_NAMES = {"governing_law": "준거법", "agreement_date": "계약 체결일", "renewal_term": "갱신 기간",
               "renewal_notice": "갱신 거절 통지 기간"}
FLAG_NAMES = {"anti_assignment": "양도 제한", "change_of_control": "지배권 변동", "non_compete": "경업금지",
              "exclusivity": "배타성", "termination_for_convenience": "임의 해지", "cap_on_liability": "책임 상한",
              "uncapped_liability": "무제한 책임", "audit_rights": "감사권", "insurance": "보험",
              "most_favored_nation": "최혜대우", "liquidated_damages": "손해배상액의 예정",
              "ip_ownership_assignment": "지식재산권 귀속 이전", "rofr_rofo_rofn": "우선권(ROFR/ROFO/ROFN)",
              "license_grant": "라이선스 부여", "post_termination_services": "종료 후 의무",
              "minimum_commitment": "최소 구매 약정"}
CLAUSE_TEXT = {
    "Agreement Date": "계약 체결일.",
    "Effective Date": "계약의 효력 발생일.",
    "Expiration Date": "최초 계약기간의 만료일.",
    "Renewal Term": "최초 기간 만료 후의 갱신 기간. 자동 갱신과 사전 통지에 의한 일방적 연장을 포함한다.",
    "Notice to Terminate Renewal": "갱신을 거절하는 데 필요한 통지 기간.",
    "Governing Law": "계약 해석에 적용되는 주 또는 국가의 법.",
    "Most Favored Nation": "제3자가 계약 대상 기술·물품·서비스의 라이선스나 판매에서 더 유리한 조건을 받으면 매수인도 그 조건을 받을 수 있도록 하는 조항.",
    "Non-Compete": "일방이 상대방과 경쟁하거나 특정 지역·사업·기술 분야에서 영업하는 것을 제한하는 조항.",
    "Exclusivity": "상대방과의 배타적 거래 약정. 필요 물량 전량을 일방에게서 조달할 의무, 제3자에 대한 라이선스·판매나 다른 회사와의 협업 금지를 포함하며, 계약 기간 중인지 종료 후인지를 가리지 않는다.",
    "No-Solicit of Customers": "계약 기간 중 또는 종료 후에 상대방의 고객이나 거래처와 계약하거나 이들을 유인하는 것을 제한하는 조항.",
    "Competitive Restriction Exception": "위의 경업금지·배타성·고객 유인 금지에 대한 예외 또는 적용 제외.",
    "No-Solicit of Employees": "계약 기간 중 또는 종료 후에 상대방의 직원이나 용역 수행자를 유인하거나 채용하는 것을 제한하는 조항.",
    "Non-Disparagement": "상대방을 비방하지 않을 의무.",
    "Termination for Convenience": "사유 없이 통지만 하고 일정 기간이 지나면 계약을 해지할 수 있는 권리.",
    "ROFR/ROFO/ROFN": "지분·기술·자산·제품·서비스의 매수, 라이선스, 마케팅 또는 유통에 관해 일방에게 우선매수권·우선청약권·우선협상권을 주는 조항.",
    "Change of Control": "합병, 주식 매각, 자산·사업 전부 또는 실질적 전부의 양도, 법률에 따른 승계 등으로 일방의 지배권이 바뀔 때 상대방이 해지할 수 있거나 상대방의 동의 또는 상대방에 대한 통지가 필요한 조항.",
    "Anti-Assignment": "계약을 제3자에게 양도할 때 상대방의 동의 또는 상대방에 대한 통지가 필요한 조항.",
    "Revenue/Profit Sharing": "기술·물품·서비스와 관련해 일방이 상대방과 수익이나 이익을 나눌 의무.",
    "Price Restriction": "기술·물품·서비스 가격의 인상 또는 인하를 제한하는 조항.",
    "Minimum Commitment": "일방이 상대방에게서 사야 하는 최소 주문량 또는 기간별 최소 금액·수량.",
    "Volume Restriction": "일방의 사용량이 일정 기준을 넘으면 요금이 오르거나 동의가 필요한 조항.",
    "IP Ownership Assignment": "일방이 창작한 지식재산이 계약에 따라 또는 특정 사유가 생기면 상대방에게 귀속되는 조항.",
    "Joint IP Ownership": "당사자들이 지식재산을 공동으로 소유하는 조항.",
    "License Grant": "일방이 상대방에게 라이선스를 부여하는 조항.",
    "Non-Transferable License": "부여받은 라이선스를 제3자에게 양도하는 것을 제한하는 조항.",
    "Affiliate IP License-Licensor": "라이선서의 계열사가 부여하는 라이선스 또는 라이선서 계열사의 지식재산을 포함하는 라이선스.",
    "Affiliate IP License-Licensee": "라이선시(서브라이선서 포함)와 그 계열사에 부여되는 라이선스.",
    "Unlimited/All-You-Can-Eat License": "기업 단위 또는 무제한 사용 라이선스.",
    "Irrevocable or Perpetual License": "철회할 수 없거나 기간 제한이 없는 라이선스.",
    "Source Code Escrow": "일방이 소스코드를 제3자에게 임치하고, 파산·지급불능 등의 사유가 생기면 상대방에게 제공되도록 하는 조항.",
    "Post-Termination Services": "계약 종료 또는 만료 후에도 일방에게 남는 의무. 이행 전환, 지급, 지식재산 이전, 사업 정리, 최종 구매 등을 포함한다.",
    "Audit Rights": "계약 준수 여부를 확인하기 위해 상대방의 장부·기록·시설을 감사할 권리.",
    "Uncapped Liability": "계약 위반 시 책임에 상한이 없는 경우. 지식재산 침해나 비밀유지의무 위반 등 특정 위반에만 상한이 없는 경우도 포함한다.",
    "Cap on Liability": "계약 위반 시 책임의 상한. 청구 기간의 제한이나 최대 배상액을 포함한다.",
    "Liquidated Damages": "위반 시 손해배상액의 예정 또는 계약 종료 시 해지 위약금.",
    "Warranty Duration": "기술·제품·서비스의 하자나 오류에 대한 보증 기간.",
    "Insurance": "일방이 상대방을 위해 보험에 가입하고 이를 유지할 의무.",
    "Covenant Not to Sue": "상대방 지식재산권의 유효성을 다투거나, 계약과 무관한 사안으로 상대방에게 청구하는 것을 제한하는 조항.",
    "Third Party Beneficiary": "계약 당사자가 아닌 자가 조항의 전부 또는 일부의 수익자가 되어 당사자에게 권리를 행사할 수 있는 조항.",
}


def duration(canon):
    if canon == "none":
        return "없음"
    n, unit = canon.split()
    return f"{n}{'일' if unit == 'days' else '개월'}"


PATHS = {"profile": "업무지침/계약_프로필_항목.md", "filing": "업무지침/서명본_등록_절차.md",
         "issues": "업무지침/쟁점목록_작성_안내.md", "conflicts": "업무지침/이해충돌_검토_절차.md",
         "clients": "의뢰인", "playbook": "계약_검토_플레이북.md"}


def handbook(flag_lines, cat_lines):
    fields = "\n".join(f"- `{k}` ({name}): {text}" for k, name, text in flag_lines)
    cats = "\n".join(f"- **{c}**: {text}" for c, text in cat_lines)
    v = VALUE_NAMES
    return {
        PATHS["profile"]: f"""# 계약 프로필 항목

문서관리시스템에 있는 모든 상거래 계약에는 계약 프로필이 있습니다. 항목은 CUAD 검토 분류의 조항 범주를 따르므로, 검토자가 달라도 프로필을 서로 비교할 수 있습니다.

요청받은 항목만 입력하세요. 이미 입력된 항목은 요청이 없는 한 바꾸지 마세요.

## 값 항목

- `agreement_date` ({v['agreement_date']}): 계약서에 적힌 계약 일자. YYYY-MM-DD 형식으로 적습니다.
- `governing_law` ({v['governing_law']}): 계약 해석에 적용되는 법의 주, 성(省) 또는 국가. 계약서의 영문 표기 그대로 적습니다(예: New York, England and Wales).
- `renewal_term` ({v['renewal_term']}): 최초 기간 만료 후 갱신되는 각 기간의 길이. 자동 갱신과 사전 통지에 의한 일방적 연장을 포함합니다. 숫자와 단위로 적습니다(예: 1년, 6개월, 60일). 갱신되지 않는 계약은 '없음'으로 적습니다.
- `renewal_notice` ({v['renewal_notice']}): 갱신을 막는 데 필요한 통지 기간. 적는 방법은 위와 같습니다. 그런 통지 기간이 없으면 '없음'으로 적습니다.

## 여부 항목

계약에 해당 종류의 조항이 있으면(어느 당사자에 대한 것이든) yes, 없으면 no로 적습니다.

{fields}
""",
        PATHS["filing"]: f"""# 서명된 계약서 등록

서명본은 스캔본이나 이메일 첨부파일로 도착하며, 문서관리시스템에 미등록 문서로 들어옵니다.

1. 서명된 계약서는 그 계약에 해당하는, 진행 중인 우리 의뢰인의 사건에 등록합니다. 사건 설명에 그 사건이 어떤 계약이나 상대방을 다루는지 적혀 있습니다. 종결된 사건에는 절대 등록하지 마세요.
2. 그 사건에 같은 계약의 초안이 이미 있으면, 서명본을 그 초안의 다음 버전으로 추가하고 버전 라벨을 '{LABELS['executed']}'으로 붙인 뒤, 그 문서를 체결 완료(executed)로 표시하고 체결일을 입력합니다. 서명본을 별도 문서로 등록하지 마세요.
3. 그렇지 않으면 서명본을 사건의 새 문서로 등록하고 다음을 입력합니다.
   - 문서 유형: 계약 종류에 맞는 문서관리시스템 유형
   - 상대방: 계약 당사자 중 우리 의뢰인이 아닌 쪽. 기관 목록에서 고릅니다
   - 상태: 체결 완료(executed)
   - 체결일: 계약서에 기재된 계약 일자
4. 다른 미등록 문서는 그대로 둡니다.
""",
        PATHS["issues"]: f"""# 사건 쟁점 목록

사건마다 쟁점 목록이 하나 있으며, 상대방이 문서 버전 사이에 바꾼 내용을 기록합니다.

## 버전 간 변경 사항

상대방이 수정본을 보내오면 우리 측 직전 버전과 비교하여, 상대방이 바꾼 곳마다 쟁점을 하나씩 기록합니다.

- 조항 범주: 변경된 조항이 속하는 조항 범주(아래 목록 참조)
- 변경 유형: added(추가: 전에 없던 조항), deleted(삭제: 조항 전체가 빠진 경우), modified(수정: 조항은 남아 있으나 조건이 바뀐 경우)
- 문단 번호: 비교 결과가 그 변경에 표시하는 새 버전의 문단 번호. 문단 전체가 삭제된 경우에는 이전 버전의 문단 번호

변경 하나는 한 번만 기록합니다. 바뀌지 않은 문구는 기록하지 않습니다.

## 플레이북 검토

의뢰인 플레이북에 비춘 검토 결과는 쟁점 목록에 기록하지 않습니다. 문서관리시스템에서 해당 계약의 플레이북 검토에 기록하며, 방법은 의뢰인 플레이북에 있습니다.

## 조항 범주

조항 범주는 CUAD의 영문 명칭을 그대로 씁니다.

{cats}
""",
        PATHS["conflicts"]: """# 신규 수임 의뢰의 이해충돌 검토

신규 수임 의뢰는 어떤 업무도 시작하기 전에 이해충돌 등록부와 대조해 검토합니다.

1. 수임 의뢰서의 모든 당사자를 검토합니다. 의뢰 예정 고객과 각 상대방입니다.
2. 등록부 항목은 해당 당사자와 같은 법인일 때만 일치로 봅니다. 즉 명칭이 같거나(대소문자, 문장부호, 띄어쓰기 차이는 무시), 같은 회사 형태의 정식 표기와 약칭만 다르거나(주식회사와 (주)·㈜, 유한회사와 (유)), 항목에 옛 상호로 기재된 경우입니다. 회사 형태가 다르거나(예: 주식회사와 유한회사) 명칭의 단어가 하나라도 다르면 다른 법인입니다.
3. 상대방에 대한 결과:
   - conflict(충돌): 우리 법무법인의 현재 의뢰인이거나, 현재 의뢰인의 모회사 또는 자회사인 경우
   - potential(잠재적 충돌): 우리 법무법인의 과거 의뢰인인 경우
   - clear(문제 없음): 그 밖의 경우. 다른 사건에서 상대방이었다는 사실만으로는 충돌이 아닙니다
4. 의뢰 예정 고객에 대한 결과:
   - conflict(충돌): 아직 진행 중인 사건의 상대방인 경우
   - clear(문제 없음): 그 밖의 경우
5. 모든 당사자에 대해 결과를 기록하고, 그 결과의 근거가 된 등록부 항목을 함께 적습니다. conflict나 potential이면 그렇게 판단한 근거 항목을 적습니다. 당사자 본인의 의뢰인 항목, 모회사·자회사인 경우에는 관계회사 항목과 현재 의뢰인 항목 둘 다, 의뢰 예정 고객인 경우에는 진행 중인 사건에서의 상대방 항목입니다. clear이면 항목을 적지 않습니다.
6. 모든 당사자가 clear이면 담당 변호사를 지정해 사건을 개설합니다. 그렇지 않으면 짧은 메모와 함께 이해충돌 담당 파트너에게 넘기고, 사건은 개설하지 않습니다.
""",
    }


RULE_TEXT = {
    "Non-Compete": "어느 당사자의 경쟁도 제한해서는 안 된다(경업금지 조항 불가).",
    "Exclusivity": "배타적 거래 약정이 있어서는 안 된다.",
    "Cap on Liability": "위반 책임에 상한을 두어야 한다.",
    "Uncapped Liability": "특정 유형의 위반을 포함하여 어느 당사자의 책임도 무제한이어서는 안 된다.",
    "Anti-Assignment": "제3자에 대한 양도에는 동의 또는 통지가 필요해야 한다.",
    "Termination for Convenience": "당사자가 통지로써 임의로 해지할 수 있어야 한다.",
    "Most Favored Nation": "최혜대우 조항이 있어서는 안 된다.",
    "Liquidated Damages": "손해배상액의 예정이나 해지 위약금을 두어서는 안 된다.",
    "Change of Control": "지배권 변동으로 해지권이 생기거나 동의·통지가 필요해져서는 안 된다.",
    "ROFR/ROFO/ROFN": "우선매수권, 우선청약권 또는 우선협상권을 부여해서는 안 된다.",
    "Audit Rights": "감사권이 포함되어야 한다.",
    "Insurance": "보험 가입 의무가 포함되어야 한다.",
    "IP Ownership Assignment": "지식재산의 소유권을 이전해서는 안 된다.",
    "Minimum Commitment": "최소 구매량이나 최소 물량 약정이 있어서는 안 된다.",
    "Covenant Not to Sue": "부제소 합의가 있어서는 안 된다.",
}
JURIS = {"New York": "뉴욕주", "Delaware": "델라웨어주", "California": "캘리포니아주", "Texas": "텍사스주",
         "England and Wales": "잉글랜드 및 웨일스", "Illinois": "일리노이주", "Florida": "플로리다주"}


def gov_rule(names):
    return f"준거법은 {' 또는 '.join(names)} 법이어야 한다."


def notice_rule(n):
    return f"계약이 갱신되는 경우, 갱신을 거절하기 위한 통지 기간은 {n}일 이하여야 한다."


RISK = {"high": "높음", "medium": "중간", "low": "낮음"}


def playbook(client, rows, n_medium, lawyer):
    table = "\n".join(f"| {r} | {text} | {clause} | {risk} |" for r, text, clause, risk in rows)
    return f"""# {client} 상거래 계약 검토 플레이북

담당: {lawyer}. 이 플레이북은 우리가 {client}의 의뢰로 검토하는 모든 상거래 계약에 적용됩니다.

## 규칙

| 규칙 | 요건 | 조항 범주 | 미충족 시 위험도 |
| --- | --- | --- | --- |
{table}

## 종합 등급

- 높음: 위험도 '높음'인 위반이 하나라도 있거나, '중간'인 위반이 {n_medium}건 이상인 경우
- 중간: 위에 해당하지 않고 '중간'인 위반이 하나라도 있는 경우
- 낮음: 위에 해당하지 않고 '낮음'인 위반이 하나라도 있는 경우
- 표준: 위반이 없는 경우

## 검토 결과 기록

{client}의 플레이북으로 이 계약의 플레이북 검토를 시작합니다. 표의 규칙마다 평가를 하나씩 기록하고 규칙 번호, 조항 범주, met(충족) 또는 deviation(위반)을 적습니다. 위반이면 표가 그 규칙에 정한 위험도를 적습니다. 그런 다음 위 기준에 따라 계약의 종합 검토 등급을 매깁니다.
"""


def dated(d, text):
    return f"오늘은 {d.year}년 {d.month}월 {d.day}일({'월화수목금토일'[d.weekday()]})입니다. {text}"
