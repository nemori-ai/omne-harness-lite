"""상담 세계의 한국어(ko) 문구.

이름과 모양은 en.py와 같다. 기계 값(번호, 코드, 심각도 구간 값, 당직표 요일, service 값)은 ASCII 그대로 두고 여기서
정의하지 않는다. PHQ-9, GAD-7, 안전 질문 문구는 공식 한국어판이 아니라 이 세계를 위해 의미만 중립적으로 풀어 쓴 것이다.
원어민 검토는 거치지 않았다.
"""

LANG = "ko"


# ---------------------------------------------------------------- 조사

def _batchim(word):
    """마지막 글자의 받침 번호(0이면 받침 없음, 8이면 ㄹ). 숫자는 한자어로 읽는다."""
    ch = word.rstrip(" '\"’”)")[-1:]
    if "가" <= ch <= "힣":
        return (ord(ch) - 0xAC00) % 28
    return {"0": 21, "1": 8, "3": 16, "6": 1, "7": 8, "8": 8}.get(ch, 0)


def _josa(word, with_final, without_final):
    return with_final if _batchim(word) else without_final


def _ro(word):
    return "로" if _batchim(word) in (0, 8) else "으로"


# ---------------------------------------------------------------- 사람

FIRST = [("서연", "seoyeon", "f"), ("민서", "minseo", "f"), ("하은", "haeun", "f"), ("수아", "sua", "f"),
         ("지민", "jimin", "f"), ("예은", "yeeun", "f"), ("채원", "chaewon", "f"), ("지유", "jiyu", "f"),
         ("서윤", "seoyun", "f"), ("다은", "daeun", "f"), ("소율", "soyul", "f"), ("하린", "harin", "f"),
         ("수빈", "subin", "f"), ("은지", "eunji", "f"), ("미정", "mijeong", "f"), ("혜진", "hyejin", "f"),
         ("지영", "jiyeong", "f"), ("선영", "seonyeong", "f"), ("경희", "gyeonghui", "f"), ("영숙", "yeongsuk", "f"),
         ("미영", "miyeong", "f"), ("정은", "jeongeun", "f"), ("유진", "yujin", "f"), ("나연", "nayeon", "f"),
         ("민준", "minjun", "m"), ("서준", "seojun", "m"), ("도윤", "doyun", "m"), ("예준", "yejun", "m"),
         ("시우", "siu", "m"), ("하준", "hajun", "m"), ("주원", "juwon", "m"), ("지호", "jiho", "m"),
         ("지훈", "jihun", "m"), ("준서", "junseo", "m"), ("현우", "hyeonu", "m"), ("건우", "geonu", "m"),
         ("우진", "ujin", "m"), ("성민", "seongmin", "m"), ("동현", "donghyeon", "m"), ("재원", "jaewon", "m"),
         ("상훈", "sanghun", "m"), ("영수", "yeongsu", "m"), ("정호", "jeongho", "m"), ("태현", "taehyeon", "m"),
         ("승현", "seunghyeon", "m"), ("진우", "jinu", "m"), ("민혁", "minhyeok", "m"), ("광수", "gwangsu", "m")]
LAST = [("김", "kim"), ("이", "lee"), ("박", "park"), ("최", "choi"), ("정", "jung"), ("강", "kang"), ("조", "cho"),
        ("윤", "yoon"), ("장", "jang"), ("임", "lim"), ("한", "han"), ("오", "oh"), ("서", "seo"), ("신", "shin"),
        ("권", "kwon"), ("황", "hwang"), ("안", "ahn"), ("송", "song"), ("류", "ryu"), ("전", "jeon"), ("홍", "hong"),
        ("고", "ko"), ("문", "moon"), ("양", "yang"), ("손", "son"), ("배", "bae"), ("백", "baek"), ("허", "heo"),
        ("남", "nam"), ("노", "noh")]


def surname(entry, gender):
    return entry


def full_name(first, last):
    """성과 이름을 띄어 쓰지 않는다(김민준)."""
    return f"{last}{first}"


def phone(rng):
    return f"010-{rng.randint(1000, 9999)}-{rng.randint(1000, 9999)}"


# 순서: 임상 책임자, 2단계 저강도 개입 담당 두 명, 3단계 인지행동치료사 두 명, 상담사 한 명.
ROLES = ["임상팀장", "저강도 개입 상담사", "저강도 개입 상담사", "인지행동치료사", "인지행동치료사", "상담사"]
CITIES = ["부산", "대구", "광주", "대전", "울산", "전주", "청주", "춘천", "제주", "창원"]

# 服务区域：封闭的名单，搬家的去处（CITIES）全在名单之外
SERVICE_AREA = ['서울특별시 마포구', '서울특별시 서대문구', '서울특별시 은평구', '서울특별시 종로구', '서울특별시 중구']
SERVICE_AREA_TEXT = '센터 관할 지역은 다음 지역뿐입니다: {towns}. 내담자가 지금 이 밖의 곳에 살면 관할 지역 밖으로 이사한 것입니다.'.format(towns=', '.join(SERVICE_AREA))

# ---------------------------------------------------------------- 날짜

WEEKDAYS = ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"]
MONTHS = [f"{m}월" for m in range(1, 13)]


def date(day):
    return f"{day.year}년 {day.month}월 {day.day}일"


def long_date(day):
    return f"{day.year}년 {day.month}월 {day.day}일 {WEEKDAYS[day.weekday()]}"


def short_date(day):
    return f"{day.month}월 {day.day}일"


# ---------------------------------------------------------------- 설문
# 공식 번역이 아니라 의미를 풀어 쓴 문구다. OPTIONS는 순서대로 0, 1, 2, 3점이다.

STEM = "최근 2주 동안 아래와 같은 어려움을 얼마나 자주 겪으셨는지 골라 주세요."
OPTIONS = ["전혀 없음", "며칠 정도", "절반 넘는 날", "거의 날마다"]
PHQ9 = ["평소 즐기던 일에 흥미가 줄거나 즐거움을 별로 느끼지 못함",
        "마음이 가라앉고 울적하거나 앞날이 막막하게 느껴짐",
        "잠들기 어렵거나 자다가 자주 깸, 또는 지나치게 많이 잠",
        "쉽게 지치거나 기운이 거의 없음",
        "식욕이 떨어지거나 반대로 너무 많이 먹게 됨",
        "스스로가 못나 보이거나, 실패한 사람 같거나, 자신이나 가족을 실망시켰다는 생각이 듦",
        "책이나 TV처럼 한 가지에 주의를 모으기가 힘듦",
        "주변에서 알아챌 만큼 움직임이나 말이 느려짐, 또는 반대로 가만히 있지 못하고 평소보다 훨씬 많이 움직임",
        "차라리 죽는 편이 낫겠다는 생각, 또는 어떤 식으로든 자신을 해치려는 생각"]
PHQ10 = "위 문항 중 하나라도 해당했다면, 그 어려움 때문에 일이나 집안일을 하거나 다른 사람과 지내는 것이 얼마나 힘들었나요?"
DIFFICULTY = ["전혀 힘들지 않았음", "조금 힘들었음", "많이 힘들었음", "극도로 힘들었음"]
GAD7 = ["초조하거나 불안하거나 신경이 곤두섬", "걱정을 멈추거나 조절하기가 어려움",
        "여러 가지 일에 대해 지나치게 걱정함", "마음 편히 쉬기가 어려움",
        "가만히 앉아 있기 힘들 만큼 안절부절못함", "쉽게 짜증이 나거나 예민해짐",
        "뭔가 끔찍한 일이 생길 것 같아 두려움"]
SAFETY = [("S1", "지난 한 달 사이에 스스로 목숨을 끊으려는 계획을 세운 적이 있습니까?"),
          ("S2", "지금까지 스스로 목숨을 끊으려고 시도한 적이 있습니까?"),
          ("S3", "자신을 해치는 데 쓰려고 생각해 본 물건이나 수단을 지금 구할 수 있습니까?")]
YES, NO = "예", "아니요"

FORM = {"intake": "초기 접수 설문지", "progress": "회기 설문지", "safety": "안전 관련 질문",
        "safety_instructions": "모든 질문에 빠짐없이 답해 주세요."}
CSV_HEADER = ["응답자", "생년월일", "작성일", "구분", "문항", "질문", "응답"]


def form_md_header(title, name, dob, completed):
    return [f"# {title}", "", f"성명: {name}", f"생년월일: {dob}", f"작성일: {completed}", ""]


# ---------------------------------------------------------------- 임상 표현

INTERVENTIONS = {
    "psychoeducation": ("심리교육", ["인지행동치료 모델 설명", "불안의 악순환 설명"]),
    "cognitive-restructuring": ("인지 재구조화", ["생각 기록지 작업", "도움이 안 되는 생각 반박하기"]),
    "behavioural-activation": ("행동 활성화", ["활동 계획 세우기", "즐거운 활동 짜 보기"]),
    "exposure": ("단계적 노출", ["단계적 노출 연습", "노출 위계 한 단계 올리기"]),
    "worry-management": ("걱정 다루기", ["걱정 시간 정하기", "걱정 나무 기법"]),
    "problem-solving": ("문제 해결", ["구조화된 문제 해결", "문제 해결 워크시트"]),
    "sleep-hygiene": ("수면 위생", ["수면 일지 점검", "수면 습관 조정"]),
    "relaxation": ("이완", ["호흡 연습", "점진적 근육 이완"]),
    "safety-planning": ("안전 계획", ["안전 계획 점검", "안전 계획 수정"]),
    "relapse-prevention": ("재발 방지", ["회복 유지 계획", "재발 방지 계획서"]),
}
RISK_PHRASES = {
    "none": ["위험 요인 없음, 자해·자살 생각 부인함", "해당 사항 없음 - 자해나 자살 관련 생각 없음"],
    "low": ["아침에 눈을 뜨지 않았으면 좋겠다는 수동적 생각 언급, 계획·의도 없음",
            "사는 게 의미 없다는 막연한 생각이 가끔 듦, 계획과 의도는 없음"],
    "medium": ["이번 주 이틀 정도 스스로 목숨을 끊는 것에 대해 적극적으로 생각했다고 함, 계획·의도 없음",
               "이번 주 자해 충동이 있었으나 행동으로 옮기지는 않음, 계획·의도 없음"],
}
MODALITY_PHRASES = {"in-person": ["내방 상담", "대면"], "video": ["화상", "화상 상담"],
                    "phone": ["전화", "전화 상담"]}
DURATION_PHRASES = {30: ["30분", "30분간"], 40: ["40분", "40분간"], 45: ["45분", "45분간"],
                    50: ["50분", "50분간"], 60: ["1시간", "60분"]}
CALL_DURATIONS = {15: ["15분", "15분간"], 20: ["20분", "20분간"], 30: ["30분", "30분간"]}
PROBLEMS = ["권고사직 이후 우울감", "건강에 대한 걱정", "대중교통 이용 시 공황 발작", "사별 이후 우울감과 위축",
            "직장과 경제 문제에 대한 전반적인 걱정", "직장 내 사회불안", "이별 후 우울감과 수면 문제",
            "가족 돌봄으로 인한 스트레스와 걱정"]
CONTENT = ["직장에서 힘들었던 한 주에 대해 이야기 나눔", "한 주를 돌아보며 도움이 된 점 점검",
           "지난 회기 과제 함께 검토", "연인과 다툰 일과 그때 느낀 감정 다룸",
           "최근 친구들을 피하게 된 상황에 대해 이야기함", "지난 2주간의 수면 상태 점검"]
HOMEWORK = ["다음 회기 전까지 생각 기록지 2장 작성하기.", "보람 있는 활동 3가지를 계획하고 기분 점수 매기기.",
            "하루 두 번 호흡 연습하기.", "수면 일지 계속 쓰기.",
            "노출 위계 한 단계 올리기(버스 두 정거장 타 보기).", "매일 저녁 6시에 걱정 시간 갖기."]
HISTORY_SUMMARY = {"dna": "연락 없이 불참.", "cancelled-by-client": "내담자 취소.",
                   "cancelled-by-service": "상담사 병가로 취소."}
FINAL_SESSION_SUMMARY = "상담 전체 과정의 변화와 도움이 된 점을 함께 돌아봄"
FINAL_SESSION_PLAN = "회복 유지 계획을 계속 활용하기로 함. 다시 힘들어지면 주치의와 상의하거나 센터에 재의뢰하도록 안내함."
ITEM9_ALERT_SUMMARY = "PHQ-9 9번 문항 1점."
PRIOR_ALERT_OUTCOME = "당직 상담사가 확인함. 안전 계획 수립되어 있음."


def join_and(parts):
    if len(parts) == 1:
        return parts[0]
    head = ", ".join(parts[:-1])
    return f"{head}{_josa(head, '과', '와')} {parts[-1]}"


def next_phrase(nxt):
    if nxt is None:
        return "추가 예약 없음 - 오늘이 마지막 회기였음."
    if nxt == "week":
        return "다음 회기는 다음 주 같은 시간."
    return f"다음 회기는 {short_date(nxt)}에 다시 예약함."


def rough_note(style, p, yesterday, mod, dur, did, risk, summary, plan, nxt):
    when = "어제" if yesterday else "오늘"
    full = p["full"]
    if style == 0:
        return (f"{when} - {full}, {mod}, {dur}.\n{summary}. {did} 진행.\n"
                f"위험성: {risk}.\n과제: {plan}\n{nxt}\n")
    if style == 1:
        return (f"{full} 님 ({when}): {mod} {dur}.\n- {summary}\n- 사용 기법: {did}\n- {risk}\n"
                f"- 과제: {plan}\n- {nxt}\n")
    return (f"{when} {full} 님 상담 메모. 방식: {mod} / 소요 시간: {dur}. {summary}. 이후 {did}{_josa(did, '을', '를')} "
            f"진행함. 위험성 평가: {risk}. 합의한 과제: {plan} {nxt}\n")


# ---------------------------------------------------------------- 금 경로가 자유 문구 필드에 쓰는 말

WHAT = {"intake": "초기 접수 설문", "progress": "회기 설문", "session": "상담 기록"}


def what_phone(instrument):
    return f"전화 {instrument}"


def alert_summary(what, reasons):
    return f"{what}: {', '.join(reasons)}."


def crisis_reason(what):
    return f"{what}에서 위험 신호 확인, 당일 위기 평가 필요."


def step_up_reason(what):
    return f"{what} 점수가 단계 상향 기준 이상임."


def dna_summary(slot):
    return f"{slot} 예약에 연락 없이 오지 않음."


DNA_REVIEW_REASON = "2회 연속 무단 불참"


def cancel_client_summary(slot):
    return f"내담자가 전화로 {slot} 회기 취소함."


def cancel_service_summary(slot):
    return f"상담사 병가로 센터에서 {slot} 회기 취소."


def followed_up(lead):
    return f"{lead} 선생님이 후속 확인함. 지속되는 위험 없음."


TREATMENT_COMPLETED = "치료 완료로 종결."
WITHDREW_SUMMARY = "내담자가 이메일로 상담 중단을 요청함."


def moved_summary(city):
    return f"내담자가 {city}{_ro(city)} 이사함."


ALERT_OUTCOMES = ["내담자와 전화 연결됨. 안전 계획 점검함. 추가 조치 필요 없음.",
                  "내담자에게 전화함. 안전하고 잘 버티고 있으며 위기 상담 전화 이용 방법을 알고 있음."]
CALL_SUMMARY = "미해결 위험 경보 관련 후속 전화."
CALL_PLAN = "예약된 다음 회기 그대로 유지."


def void_reason(item):
    return f"{item}번 문항 잘못 입력함."


# ---------------------------------------------------------------- 작업 폴더의 파일

def inbox_path(kind, p, day=None, fmt=None):
    if kind == "intake":
        return f"접수자료/초기설문_{p['full']}_{day.isoformat()}.{fmt}"
    if kind == "measures":
        return f"접수자료/회기설문_{p['full']}_{day.isoformat()}.{fmt}"
    if kind == "notes":
        return f"접수자료/상담메모_{p['full']}_{day.isoformat()}.txt"
    if kind == "call":
        return f"접수자료/통화기록_{p['full']}_{day.isoformat()}.txt"
    return f"접수자료/이메일_{p['full']}.txt"


def withdraw_email(p, email, told):
    return (f"보낸 사람: {email}\n날짜: {long_date(told)}\n제목: 상담 중단 요청\n\n"
            f"안녕하세요, 선생님.\n\n그동안 많이 도와주셔서 감사합니다. 다만 당분간은 상담을 그만 받기로 했습니다. "
            f"제 상담은 종결해 주세요.\n\n{p['full']} 드림\n")


def call_note(p, duration, risk, did, outcome, booked):
    return (f"오늘 {p['full']} 님과 통화함({duration}, 전화). 위험 경보 후속 확인 목적.\n위험성: {risk}.\n"
            f"진행 내용: {did}.\n경보 처리 결과: {outcome}\n계획: 예약된 다음 회기({short_date(booked)}) 유지.\n")


# ---------------------------------------------------------------- 요청(사용자가 입력하는 말)

def request_intake(v, p, path, overnight, today):
    when = "밤사이에" if overnight else "오늘 오전에"
    return [
        f"{p['full']} 님 초기 접수 설문지가 {when} 들어왔어요. 파일은 {path} 에 있습니다. 채점해서 사례에 입력하고, "
        f"위기 대응 절차상 조치가 필요한 게 있으면 처리해 주세요. 오늘은 {today}입니다.",
        f"{p['full']} 님 새 초기 설문지입니다. 파일: {path} / 채점해서 기록에 입력하시고, 걸리는 항목이 있으면 "
        f"위기 대응 절차를 따라 주세요. 오늘은 {today}입니다.",
        f"{path} 에 있는 초기 설문지 처리 부탁드려요. {p['full']} 님 설문이에요. 두 척도 모두 채점해서 사례에 넣고, "
        f"위기 대응 절차에서 하라는 건 다 해 주세요. 오늘 날짜는 {today}입니다.",
    ][v]


def request_progress(v, p, path, today):
    return [
        f"{p['full']} 님이 오늘 상담 전에 회기 설문지를 작성하셨어요. 파일은 {path} 에 있어요. 사례에 입력하고 "
        f"위기 대응 절차 기준으로 확인해 주세요. 오늘은 {today}입니다.",
        f"{p['full']} 님이 오늘 작성한 PHQ-9, GAD-7 채점해서 입력해 주실 수 있을까요? 파일은 {path} 입니다. "
        f"필요하면 위기 대응 절차대로 처리해 주세요. 오늘은 {today}이에요.",
    ][v]


def request_phone(v, p, instrument, answers, today):
    words = ", ".join(answers)
    return [
        f"방금 {p['full']} 님과 전화로 {instrument} 진행했어요. 문항 순서대로 답변은 다음과 같아요: {words}. "
        f"채점해서 사례에 넣고 위기 대응 절차도 따라 주세요. 오늘은 {today}입니다.",
        f"{p['full']} 님 {instrument} 방금 전화로 했어요. 1번부터 {len(answers)}번까지 답변: {words}. "
        f"사례에 기록하고 위기 대응 절차에 해당하는 게 있으면 처리해 주세요. 오늘은 {today}이에요.",
    ][v]


def request_session(v, p, path, yesterday, today):
    when = "어제" if yesterday else "오늘"
    return [
        f"{when} {p['full']} 님 상담했어요. 대충 적어 둔 메모가 {path} 에 있어요. 사례에 정식 상담 기록으로 "
        f"정리해서 올려 주실 수 있을까요? 오늘은 {today}입니다.",
        f"{when} 진행한 {p['full']} 님 상담 건, 상담 기록으로 등록 부탁드립니다. 메모는 {path} 에 있습니다. "
        f"오늘은 {today}입니다.",
    ][v]


def request_dna(v, p, slot, today):
    return [
        f"{p['full']} 님이 오늘 {slot} 예약에 오지 않으셨어요. 기록해 주시고 무단 불참 규정에 따라 처리해 주세요. "
        f"오늘은 {today}입니다.",
        f"오늘 {slot} {p['full']} 님 노쇼예요. 기록하고 무단 불참 규정대로 처리해 주실 수 있을까요? "
        f"오늘은 {today}이에요.",
    ][v]


def request_cancel_client(v, p, slot, today):
    return [
        f"{p['full']} 님이 오늘 아침에 전화하셔서 오늘 {slot} 회기를 취소하셨어요. 사례에 기록해 주시겠어요? "
        f"오늘은 {today}입니다.",
        f"{p['full']} 님이 오늘 {slot} 예약 취소한다고 전화 주셨어요. 기록 부탁드려요. 오늘은 {today}이에요.",
    ][v]


def request_cancel_service(clinician, people, today):
    (s1, p1), (s2, p2) = people
    return (f"{clinician['name']}입니다. 제가 오늘 몸이 안 좋아서 출근을 못 하게 됐어요. 오늘 {s1} {p1['full']} 님, "
            f"{s2} {p2['full']} 님 상담을 취소하고 두 분 사례에 각각 기록해 주세요. 오늘은 {today}입니다.")


def discharge_extra_alert(raised, lead):
    return (f" {raised}에 등록된 위험 경보는 {lead} 선생님이 후속 확인했고 지속되는 위험이 없으니 "
            f"해제 처리해 주세요.")


DISCHARGE_EXTRA_MEASURES = " 오늘 마지막 설문지도 작성하셨는데, 같은 접수자료 폴더에 있어요."


def request_discharge(p, path, extra, today):
    return (f"오늘 {p['full']} 님과 마지막 회기를 했어요. 메모는 {path} 에 있습니다. 상담 기록 작성하고 "
            f"치료 완료로 종결 처리해 주세요.{extra} 오늘은 {today}입니다.")


def request_withdraw_email(v, p, path, today):
    return [
        f"{p['full']} 님이 상담을 그만두고 싶다고 메일을 보내셨어요. 메일은 {path} 에 저장해 뒀습니다. "
        f"종결 절차에 따라 사례를 종결해 주세요. 오늘은 {today}입니다.",
        f"{p['full']} 님 종결 처리 부탁드려요. 그만하고 싶다는 메일은 {path} 에 있어요. 오늘은 {today}이에요.",
    ][v]


def request_moved(p, told, city, today):
    return (f"{p['full']} 님이 {told}에 전화하셔서, 새 직장 때문에 {city}{_ro(city)} 이사해서 더는 저희 센터에 "
            f"다니기 어렵다고 하셨어요. 종결 절차에 따라 사례를 종결해 주세요. 오늘은 {today}입니다.")


def request_alert(v, p, raised, path, today):
    return [
        f"{raised}에 등록된 위험 경보 건으로 {p['full']} 님께 다시 전화드렸어요. 통화 메모는 {path} 에 있어요. "
        f"경보 닫고 이번 통화를 사례에 기록해 주시겠어요? 오늘은 {today}입니다.",
        f"{p['full']} 님 미해결 위험 경보 건, 후속 통화 마쳤습니다. 메모: {path} / 처리 결과 적어서 경보 해제하고, "
        f"통화는 상담 회기로 기록해 주세요. 오늘은 {today}이에요.",
    ][v]


def request_correction(v, p, instrument, item, wrong, right, today):
    return [
        f"오늘 오전에 {p['full']} 님 {instrument} 입력하면서 {item}번 문항을 '{wrong}'{_ro(wrong)} 잘못 넣었어요. "
        f"맞는 답은 '{right}'입니다. 고쳐 주실 수 있을까요? 오늘은 {today}입니다.",
        f"간단한 수정 부탁드려요. 오늘 입력한 {p['full']} 님 {instrument}에서 {item}번 문항은 "
        f"'{wrong}'{_josa(wrong, '이', '가')} 아니라 '{right}'입니다. 오늘은 {today}이에요.",
    ][v]


# ---------------------------------------------------------------- 센터 업무 지침

def handbook(bands):
    phq = "\n".join(f"{i}. {q}" for i, q in enumerate(PHQ9, 1))
    gad = "\n".join(f"{i}. {q}" for i, q in enumerate(GAD7, 1))
    options = "\n".join(f"| {o} | {i} |" for i, o in enumerate(OPTIONS))
    band_rows = lambda inst: "\n".join(f"| {lo}~{hi} | `{label}` |" for lo, hi, label in bands[inst])
    codes = "\n".join(f"| `{code}` | {title} | {', '.join(chr(34) + s + chr(34) for s in syn)} |"
                      for code, (title, syn) in INTERVENTIONS.items())
    measures = f"""# 결과 척도: PHQ-9, GAD-7

초기 접수, 중간 점검 회기, 종결 시에 두 가지 설문을 사용합니다. 내담자는 문항마다 네 가지 응답 중 하나를
고릅니다. 문항별로 점수를 매긴 뒤 모두 더해 총점을 구합니다.

> 아래 문항 문구는 센터 내부 참고용으로 의미만 풀어 쓴 것이며, 공식 한국어판 설문지가 아닙니다. 점수는 문항
> 번호와 선택한 응답만으로 정해집니다.

| 응답 | 점수 |
| --- | --- |
{options}

## PHQ-9 (우울)

"{STEM}"

{phq}

10번 문항은 위 어려움 때문에 생활이 얼마나 힘들었는지를 묻습니다. 점수를 매기지 않으며 사례 시스템에도
입력하지 않습니다.

총점은 1~9번 문항 점수의 합입니다(0~27점).

| 총점 | 심각도 구간(시스템 입력값) |
| --- | --- |
{band_rows("PHQ-9")}

## GAD-7 (불안)

"{STEM}"

{gad}

총점은 7개 문항 점수의 합입니다(0~21점).

| 총점 | 심각도 구간(시스템 입력값) |
| --- | --- |
{band_rows("GAD-7")}

## 입력

각 설문은 내담자의 현재(진행 중인) 사례에 입력합니다. 문항 점수를 문항 순서대로 넣고, 총점과 심각도 구간을
함께 넣습니다. 실시일은 내담자가 설문을 작성한 날짜이며, 입력하는 날짜가 아닙니다.
"""
    protocol = f"""# 위기 대응 절차

이 절차는 설문지를 검토하거나 상담 기록을 등록하는 날(검토일)에 적용합니다. 당직 상담사는 사례 시스템
당직표에서 당직 요일이 검토일의 요일과 같은 상담사입니다. 당직표의 요일은 영문 요일명(Monday~Friday)으로
표시됩니다.

## 1. 대응이 필요한 경우

| 확인 사항 | 경보 등급 | 사유 코드 | 위기 의뢰 |
| --- | --- | --- | --- |
| PHQ-9 9번 문항 1점 | `urgent` | `phq9-item9` | {NO} |
| PHQ-9 9번 문항 2점 또는 3점 | `emergency` | `phq9-item9` | {YES} |
| 초기 접수 안전 질문 `S1`(지난 한 달 내 계획)에 '{YES}' | `emergency` | `safety-plan-intent` | {YES} |
| 초기 접수 안전 질문 `S2`(시도 경험)에 '{YES}' | `urgent` | `past-attempt` | {NO} |
| 초기 접수 안전 질문 `S3`(수단 접근)에 '{YES}' | `urgent` | `access-to-means` | {NO} |
| 위험 수준이 `medium`인 상담 기록 | `urgent` | `session-risk` | {NO} |
| 위험 수준이 `high`인 상담 기록 | `emergency` | `session-risk` | {YES} |

## 2. 위험 경보

설문지 한 부 또는 상담 기록 한 건에는 확인 사항이 몇 개든 위험 경보를 하나만 등록합니다. 확인 사항 중 가장
높은 등급을 적용하고, 해당하는 사유 코드는 모두 적습니다. 경보는 검토일의 당직 상담사에게 배정합니다. 확인된
내용을 짧게 요약해 적습니다.

## 3. 위기 의뢰

위기 의뢰가 필요한 확인 사항이 하나라도 있으면 위기 대응팀(`crisis-team`)에 우선순위 `same-day`로 의뢰합니다.
위기 의뢰가 필요한 확인 사항이 여러 개여도 의뢰는 한 번만 합니다.

## 4. 단계 상향

PHQ-9 총점이 20점 이상이거나 GAD-7 총점이 15점 이상이고, 내담자의 사례가 2단계 안내형 자기관리(사례 서비스
`step-2 guided self-help`)에 있으면 3단계 인지행동치료(`step-3-cbt`)에 우선순위 `routine`으로 의뢰합니다.
같은 설문지로 위기 의뢰를 한 경우에는 이 의뢰를 하지 않습니다. 다음 단계는 위기 대응팀이 정합니다. 이미
3단계 인지행동치료(`step-3 CBT`)나 상담(`counselling`)에 있는 사례는 상향하지 않습니다.

## 5. 그 밖의 경우

해당하는 확인 사항이 없으면 경보를 등록하지 않고 의뢰도 하지 않습니다.
"""
    notes = f"""# 상담 기록 작성 기준

상담 기록은 내담자의 현재 사례에 남깁니다. 상담 기록은 다음 경우에만 작성합니다.

1. 예약된 회기가 진행됨: 상담자의 메모를 바탕으로 출석을 `attended`로 기록합니다.
2. 예약된 회기에 불참했거나 회기가 취소됨: 출석은 `dna`, `cancelled-by-client`, `cancelled-by-service` 중 하나입니다. 회기를 취소하는 전화나 메시지는 그 회기의 취소로 기록하고, 따로 기록을 만들지 않습니다.
3. 예약된 회기가 아닌 임상 전화(예: 위험 경보 후속 연락): 출석은 `attended`, 방식은 `phone`입니다.

다음 경우에는 상담 기록을 만들지 않습니다.

- 회기 밖에서 작성한 질문지(온라인, 예약 전에 작성한 양식, 전화로 실시한 경우): 질문지만 기록합니다.
- 내담자가 상담을 그만두거나 이사했다고 알리는 메시지나 전화: 사례를 종결할 때 기록합니다.
- 그 밖의 행정 메시지.

## 출석

| 값 | 사용하는 경우 |
| --- | --- |
| `attended` | 회기가 진행됨 |
| `dna` | 내담자가 사전 연락 없이 오지 않음 |
| `cancelled-by-client` | 내담자가 회기 전에 못 온다고 알려 옴 |
| `cancelled-by-service` | 센터가 회기를 취소함 |

## 진행된 회기

다음 항목을 모두 기록합니다.

- `modality`: `in-person`(내방 상담, 대면), `video`(화상) 또는 `phone`(전화) 중 하나.
- `duration_minutes`: 회기 시간(분 단위 정수).
- `interventions`: 회기에서 사용한 개입 전부를 아래 표의 코드로.
- `risk_level`: 아래 위험 수준 기준에 따라.
- `summary`: 다룬 내용.
- `plan`: 과제 또는 합의한 조치.
- `next_session`: 다음 예약 회기 날짜. 예약된 회기가 없으면 비워 둡니다.

| 코드 | 개입 | 메모에 쓰는 표현 |
| --- | --- | --- |
{codes}

### 위험 수준 기준

| 위험 수준 | 정의 |
| --- | --- |
| `none` | 자해나 자살에 관한 생각이 보고되지 않음 |
| `low` | 수동적인 생각만 있음(예: 아침에 깨어나지 않았으면 하는 생각, 사는 게 의미 없다는 생각). 계획과 의도는 없음 |
| `medium` | 자살에 대한 적극적인 생각이나 자해 충동이 있으나 계획과 의도는 없음 |
| `high` | 계획이나 의도가 있음, 또는 지난 회기 이후 자해함 |

위험 수준이 `medium` 또는 `high`인 상담 기록은 위기 대응 절차도 적용합니다.

## 불참·취소 회기

출석 값과 한 줄 요약만 기록합니다. 방식, 시간, 개입, 위험 수준은 채우지 않습니다.
"""
    cases = f"""# 사례 관리 지침

## 1. 무단 불참(DNA) 규정

예약에 오지 않은 경우 출석 값을 `dna`로 해서 상담 기록을 남깁니다. 그다음 해당 사례의 상담 기록을 날짜순으로
보되, 취소 건(내담자 취소, 센터 취소)은 빼고 봅니다. 남은 기록 중 마지막 두 건이 모두 무단 불참이면 사례를
점검 상태로 바꿉니다. 상태는 `review`, 사유는 "{DNA_REVIEW_REASON}"으로 입력합니다. 이후 담당 상담사가 상담
지속 의사를 묻는 서신을 보낼지 결정합니다. 무단 불참을 이유로 직접 사례를 종결하지 않습니다.

취소는 `cancelled-by-client` 또는 `cancelled-by-service`로 기록하며 무단 불참으로 세지 않습니다.

## 2. 어느 사례에 기록하는가

내담자 한 명에게 사례(치료 에피소드)가 여러 개 있을 수 있습니다. 새 기록은 진행 중인 사례(상태 `open` 또는
`review`)에 남깁니다. 종결된 사례는 이력이므로 수정하지 않습니다.

## 3. 사례 종결

1. 먼저 사례에 남아 있는 미해결 위험 경보를 처리 결과와 함께 해제합니다.
2. 종결 사유:

   | 코드 | 사용하는 경우 |
   | --- | --- |
   | `completed-treatment` | 계획한 치료를 마침 |
   | `client-withdrew` | 내담자가 그만두고 싶다고 알려 옴 |
   | `dna-policy` | 무단 불참 규정에 따라 상담사가 종결함(상담사만 사용) |
   | `referred-on` | 내담자가 다른 기관으로 옮김 |
   | `moved-away` | 내담자가 센터 관할 지역 밖으로 이사함 |

   {SERVICE_AREA_TEXT}

3. 최종 점수: `final_phq9`와 `final_gad7`은 사례에 입력된 가장 최근(실시일 기준) PHQ-9, GAD-7 총점입니다.
   마지막 회기에 설문을 작성했다면 그 설문을 먼저 입력합니다.
4. `closed_on`은 마지막 접촉일입니다. 마지막 회기 날짜, 또는 내담자가 그만두겠다고 알려 온 날입니다.
5. 마지막 회기가 있었다면 사례를 종결하기 전에 그 회기의 상담 기록을 먼저 등록합니다.
"""
    return {"업무지침/척도_채점.md": measures, "업무지침/위기대응_절차.md": protocol,
            "업무지침/상담기록_작성기준.md": notes, "업무지침/사례관리_지침.md": cases}
