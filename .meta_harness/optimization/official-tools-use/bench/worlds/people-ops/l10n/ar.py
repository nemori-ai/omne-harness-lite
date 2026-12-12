"""النصوص العربية لعالم People Ops. الواجهة والقواعد في en.py؛ المفاتيح لا تتغير، تتغير القيم فقط.

الأرقام والتواريخ بالأرقام الغربية 0–9 كما في برامج الموارد البشرية في المنطقة، والأشهر الميلادية يناير … ديسمبر.
"""

CODE = "ar"

FIRST = [("محمد", "mohammed", "m"), ("أحمد", "ahmed", "m"), ("علي", "ali", "m"), ("عمر", "omar", "m"),
         ("يوسف", "youssef", "m"), ("خالد", "khaled", "m"), ("حسن", "hassan", "m"), ("إبراهيم", "ibrahim", "m"),
         ("كريم", "karim", "m"), ("طارق", "tarek", "m"), ("سامي", "sami", "m"), ("ماجد", "majed", "m"),
         ("فيصل", "faisal", "m"), ("زياد", "ziad", "m"), ("هشام", "hisham", "m"), ("نبيل", "nabil", "m"),
         ("رامي", "rami", "m"), ("وليد", "walid", "m"), ("مصطفى", "mostafa", "m"), ("عادل", "adel", "m"),
         ("باسل", "basel", "m"), ("أنس", "anas", "m"), ("سعيد", "saeed", "m"), ("منير", "mounir", "m"),
         ("جمال", "jamal", "m"), ("إياد", "iyad", "m"),
         ("فاطمة", "fatima", "f"), ("مريم", "maryam", "f"), ("نور", "nour", "f"), ("سارة", "sara", "f"),
         ("ليلى", "layla", "f"), ("هدى", "huda", "f"), ("رنا", "rana", "f"), ("ياسمين", "yasmin", "f"),
         ("دينا", "dina", "f"), ("سلمى", "salma", "f"), ("ريم", "reem", "f"), ("هالة", "hala", "f"), ("منى", "mona", "f"),
         ("لينا", "lina", "f"), ("آمنة", "amna", "f"), ("رشا", "rasha", "f"), ("دعاء", "doaa", "f"),
         ("شيماء", "shaimaa", "f"), ("أمل", "amal", "f"), ("جنى", "jana", "f"), ("لمى", "lama", "f"), ("سهى", "suha", "f"),
         ("نادية", "nadia", "f"), ("رهف", "rahaf", "f"), ("غادة", "ghada", "f"), ("عبير", "abeer", "f")]
LAST = [("الحسيني", "alhusseini"), ("حداد", "haddad"), ("المصري", "almasri"), ("العلي", "alali"), ("الخطيب", "alkhatib"),
        ("منصور", "mansour"), ("السيد", "alsayed"), ("الشامي", "alshami"), ("النجار", "alnajjar"), ("الزين", "alzein"),
        ("البغدادي", "albaghdadi"), ("الأحمد", "alahmad"), ("عيسى", "issa"), ("الحلبي", "alhalabi"), ("قاسم", "qasem"),
        ("سليمان", "suleiman"), ("الراشد", "alrashed"), ("التميمي", "altamimi"), ("الشريف", "alsharif"),
        ("العمري", "alomari"), ("الفارس", "alfares"), ("بدران", "badran"), ("الكردي", "alkurdi"), ("صالح", "saleh"),
        ("عثمان", "othman"), ("جابر", "jaber"), ("ناصر", "nasser"), ("حمدان", "hamdan"), ("الحربي", "alharbi"),
        ("القحطاني", "alqahtani"), ("الزهراني", "alzahrani"), ("العتيبي", "alotaibi"), ("الدوسري", "aldosari"),
        ("المغربي", "almaghribi"), ("التونسي", "altounsi"), ("بن علي", "benali"), ("الجزائري", "aljazairi"),
        ("العبيدي", "alobaidi"), ("الهاشمي", "alhashemi"), ("عبد الله", "abdullah")]


def person(rng):
    given, given_r, gender = rng.choice(FIRST)
    family, family_r = rng.choice(LAST)
    name = f"{given} {family}"
    return {"name": name, "gender": gender, "email": f"{given_r}.{family_r}", "ref": given, "sign": name}


def honor(name):
    return name


def join(names):
    return " و".join(names)  # الواو تتصل بالكلمة التالية: سارة حداد ومحمد علي


def slug(name):
    return name.replace(" ", "-")


MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
WEEKDAYS = ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"]


def long_date(day, weekday=True):
    text = f"{day.day} {MONTHS[day.month - 1]} {day.year}"
    return f"{WEEKDAYS[day.weekday()]} {text}" if weekday else text


def short_date(day):
    return f"{WEEKDAYS[day.weekday()]} {day.day} {MONTHS[day.month - 1]}"


DEPT = {"Executive": "الإدارة التنفيذية", "Engineering": "إدارة الهندسة", "Finance": "الإدارة المالية",
        "Sales": "إدارة المبيعات", "Customer Support": "إدارة دعم العملاء", "Warehouse Operations": "إدارة عمليات المستودعات",
        "People": "إدارة الموارد البشرية", "Marketing": "إدارة التسويق"}

TITLE = {
    "Chief Executive Officer": "الرئيس التنفيذي",
    "Director of Engineering": "مدير الهندسة", "Engineering Manager": "مدير فريق الهندسة",
    "Software Engineer": "مهندس برمجيات", "Senior Software Engineer": "مهندس برمجيات أول", "Data Engineer": "مهندس بيانات",
    "QA Engineer": "مهندس ضمان الجودة", "Software Engineer II": "مهندس برمجيات (المستوى الثاني)",
    "Senior Data Engineer": "مهندس بيانات أول", "IT Support Technician": "فني دعم تقنية المعلومات",
    "Controller": "المراقب المالي", "Accounting Manager": "مدير الحسابات", "Accountant": "محاسب",
    "Senior Accountant": "محاسب أول", "Payroll Specialist": "أخصائي رواتب", "Financial Analyst": "محلل مالي",
    "VP of Sales": "نائب الرئيس للمبيعات", "Sales Manager": "مدير فريق المبيعات",
    "Inside Sales Representative": "مندوب مبيعات داخلية", "Sales Development Representative": "مسؤول تطوير المبيعات (SDR)",
    "Director of Customer Support": "مدير دعم العملاء", "Support Manager": "مدير فريق الدعم",
    "Support Specialist": "أخصائي دعم", "Senior Support Specialist": "أخصائي دعم أول",
    "Customer Support Specialist": "أخصائي دعم العملاء",
    "Director of Operations": "مدير العمليات", "Warehouse Manager": "مدير المستودع", "Warehouse Associate": "عامل مستودع",
    "Forklift Operator": "مشغل رافعة شوكية", "Shipping Clerk": "موظف شحن", "Shift Lead": "مشرف وردية",
    "Delivery Driver": "سائق توصيل",
    "Head of People": "رئيس الموارد البشرية", "HR Manager": "مدير الموارد البشرية",
    "HR Business Partner": "شريك أعمال الموارد البشرية", "Recruiter": "مسؤول توظيف", "HR Coordinator": "منسق موارد بشرية",
    "Director of Marketing": "مدير التسويق", "Marketing Manager": "مدير فريق التسويق", "Marketing Specialist": "أخصائي تسويق",
    "Content Strategist": "استراتيجي محتوى"}

COMPETENCY = {
    "Safety awareness": "الوعي بالسلامة", "Reliability": "الاعتمادية", "Teamwork": "العمل الجماعي",
    "Problem solving": "حل المشكلات", "Customer empathy": "التعاطف مع العملاء", "Written communication": "التواصل الكتابي",
    "Troubleshooting": "تشخيص الأعطال", "Ownership": "تحمل المسؤولية", "Technical accounting": "المعرفة المحاسبية",
    "Attention to detail": "الاهتمام بالتفاصيل", "Communication": "التواصل", "Judgment": "حسن التقدير",
    "Technical depth": "العمق التقني", "Collaboration": "التعاون", "Customer service": "خدمة العملاء",
    "Time management": "إدارة الوقت", "Payroll knowledge": "المعرفة بالرواتب", "Confidentiality": "السرية",
    "Resilience": "الصلابة النفسية", "Coachability": "القابلية للتوجيه", "Organization": "التنظيم",
    "Data modeling": "نمذجة البيانات", "Creativity": "الإبداع", "Analytics": "التحليل"}

KNOCKOUT = {
    "Can you lift up to 50 pounds?": "هل يمكنك رفع أوزان تصل إلى 50 رطلًا (نحو 23 كغ)؟",
    "Can you work weekend shifts?": "هل يمكنك العمل في نوبات عطلة نهاية الأسبوع؟",
    "Are you available for shifts between 07:00 and 19:00 Central time?":
        "هل أنت متاح للعمل في نوبات بين 07:00 و19:00 بالتوقيت المركزي الأمريكي؟",
    "Do you have a clean driving record for the last 3 years?": "هل سجلك في القيادة نظيف خلال آخر 3 سنوات؟",
    "Can you be on call one weekend a month?": "هل يمكنك المناوبة عند الطلب في عطلة نهاية أسبوع واحدة كل شهر؟",
    "Are you comfortable making 60 outbound calls a day?": "هل يناسبك إجراء 60 مكالمة صادرة يوميًا؟"}

HEADLINE = {
    "Warehouse associate": "عامل مستودع", "Order picker": "عامل تجهيز طلبات", "Forklift operator": "مشغل رافعة شوكية",
    "Inventory clerk": "موظف مخزون", "Customer support specialist": "أخصائي دعم العملاء",
    "Help desk agent": "موظف مكتب المساعدة", "Customer service representative": "ممثل خدمة العملاء",
    "Senior accountant": "محاسب أول", "Staff accountant": "محاسب", "Accounting analyst": "محلل محاسبي",
    "Software engineer": "مهندس برمجيات", "Backend engineer": "مهندس واجهات خلفية", "Full-stack developer": "مطور برمجيات شامل",
    "Delivery driver": "سائق توصيل", "Truck driver": "سائق شاحنة", "Route driver": "سائق خط توزيع",
    "Payroll specialist": "أخصائي رواتب", "Payroll administrator": "مسؤول رواتب", "Payroll coordinator": "منسق رواتب",
    "IT support technician": "فني دعم تقنية المعلومات", "Desktop support specialist": "أخصائي دعم الأجهزة المكتبية",
    "Help desk technician": "فني مكتب المساعدة", "Sales development representative": "مسؤول تطوير المبيعات",
    "Inside sales representative": "مندوب مبيعات داخلية", "Business development rep": "مسؤول تطوير أعمال",
    "Data engineer": "مهندس بيانات", "Analytics engineer": "مهندس تحليلات", "Data platform engineer": "مهندس منصة بيانات",
    "Marketing specialist": "أخصائي تسويق", "Digital marketing coordinator": "منسق تسويق رقمي",
    "Content marketer": "مسوّق محتوى"}

SKILL = {
    "inventory": "إدارة المخزون", "forklift": "الرافعة الشوكية", "picking": "تجهيز الطلبات", "shipping": "الشحن",
    "RF scanner": "الماسح RF", "Zendesk": "Zendesk", "live chat": "الدردشة المباشرة", "phone support": "الدعم الهاتفي",
    "returns": "معالجة المرتجعات", "GAAP": "GAAP", "month-end close": "إقفال نهاية الشهر", "reconciliations": "التسويات",
    "NetSuite": "NetSuite", "Python": "Python", "Go": "Go", "PostgreSQL": "PostgreSQL",
    "distributed systems": "الأنظمة الموزعة", "route planning": "تخطيط المسارات", "DOT compliance": "الامتثال لاشتراطات DOT",
    "box truck": "شاحنة صندوقية", "tractor-trailer": "شاحنة بمقطورة", "ADP": "ADP",
    "multi-state payroll": "رواتب متعددة الولايات", "garnishments": "الحجز على الأجور", "year-end W-2": "نماذج W-2 السنوية",
    "Windows": "Windows", "macOS": "macOS", "Active Directory": "Active Directory", "hardware repair": "إصلاح الأجهزة",
    "cold calling": "الاتصال البارد", "Salesforce": "Salesforce", "prospecting": "البحث عن عملاء محتملين",
    "email sequences": "سلاسل البريد الإلكتروني", "SQL": "SQL", "dbt": "dbt", "Spark": "Spark", "Airflow": "Airflow",
    "SEO": "SEO", "email marketing": "التسويق عبر البريد الإلكتروني", "Google Analytics": "Google Analytics",
    "copywriting": "كتابة النصوص الإعلانية"}

SEAT = {"Hiring manager": "مدير التوظيف", "Functional interviewer": "محاور متخصص",
        "Cross-functional interviewer": "محاور من إدارة أخرى", "Interviewer": "المحاور {k}"}

EVENT = {"Team sync": "اجتماع الفريق", "1:1": "لقاء فردي", "Planning": "اجتماع تخطيط", "Vendor call": "مكالمة مع مورّد",
         "Project review": "مراجعة مشروع", "Focus time": "وقت تركيز", "Training": "تدريب", "Customer call": "مكالمة مع عميل",
         "Budget review": "مراجعة الميزانية", "Standup": "اجتماع يومي قصير"}

LABELS = {"out_of_office": "خارج المكتب ({type})",
          "leave_types": {"vacation": "إجازة سنوية", "sick": "إجازة مرضية", "bereavement": "إجازة وفاة",
                          "jury-duty": "خدمة هيئة المحلفين", "parental": "إجازة والدية"},
          "interview": "{kind}: {name}",
          "interview_kinds": {"panel": "مقابلة اللجنة", "phone-screen": "مقابلة هاتفية"}}

PAY_NOTE = {"BONUS-PROD": "مكافأة إنتاج أسبوعية", "BONUS-SPOT": "مكافأة تقديرية فورية"}

LEAVE_REASON = {
    "vacation": ["رحلة عائلية", "زيارة الوالدين", "الانتقال إلى شقة جديدة", "حفل زفاف صديق", "سفر في عطلة طويلة",
                 "عطلة الأطفال المدرسية", "رحلة إلى البحر", "شؤون شخصية"],
    "sick": ["موعد عند الطبيب", "إنفلونزا", "خلع ضرس", "مراجعة بعد عملية جراحية", "وعكة صحية"],
    "jury-duty": ["استدعاء لهيئة المحلفين (أُرسلت نسخة إلى الموارد البشرية)", "استدعاء للخدمة في هيئة محلفين"],
}

RATING = {4: "يفوق التوقعات", 3: "يلبي التوقعات", 2: "يلبي التوقعات جزئيًا", 1: "لا يلبي التوقعات"}
REC = {"strong-hire": "أوصي بشدة بالتوظيف", "hire": "أوصي بالتوظيف", "no-hire": "لا أوصي بالتوظيف",
       "strong-no-hire": "أوصي بشدة بعدم التوظيف"}
COMMENT = {4: ["أعلى من المستوى المطلوب بوضوح.", "من أقوى الإجابات التي سمعتها عن هذا السؤال.", "ممتاز، مع أمثلة ملموسة."],
           3: ["أداء متين مع أمثلة جيدة.", "تحقق المستوى المطلوب دون حاجة إلى توجيه كبير.", "جيد، ولا شيء يدعو للقلق."],
           2: ["استلزم الأمر توجيهًا كثيرًا.", "توجد ثغرات، وبقيت الإجابات عامة.", "متفاوت: أجزاء جيدة وأخرى ضعيفة."],
           1: ["لم يُقدَّم أي مثال عملي.", "أقل بكثير مما يتطلبه الدور.", "صعوبات واضحة طوال المقابلة."]}


def note(style, x):
    lines = []
    if style == 0:
        lines += [f"# ملاحظات مقابلة اللجنة: {x.cand}", "", f"المحاور: {x.who}", f"التاريخ: {x.day_long}", "", "التقييمات", ""]
        lines += [f"- {c}: {n} ({w}). {t}" for c, n, w, t in x.rows]
        lines += ["", f"التوصية: {x.rec}"]
    elif style == 1:
        lines += [f"{x.cand} - مقابلة اللجنة، {x.day_short}", f"ملاحظات {x.who}", ""]
        lines += [f"{c} — {w}. {t}" for c, n, w, t in x.rows]
        lines += ["", f"الخلاصة: {x.rec}."]
    else:
        lines += [f"## {x.cand} — مقابلة اللجنة ({x.day_long})", f"_المحاور: {x.who}_", "",
                  "| الكفاءة | التقييم | ملاحظات |", "| --- | --- | --- |"]
        lines += [f"| {c} | {n} – {w} | {t} |" for c, n, w, t in x.rows]
        lines += ["", f"**التوصية:** {x.rec}"]
    return "\n".join(lines) + "\n"


# صلة القرابة التي تتغير بجنس المتكلم مكتوبة «صيغة الرجل|صيغة المرأة».
BEREAVE = {"wife": ("زوجتي", "f"), "husband": ("زوجي", "m"), "partner": ("شريك حياتي", "m"), "son": ("ابني", "m"),
           "daughter": ("ابنتي", "f"), "mother": ("والدتي", "f"), "father": ("والدي", "m"), "brother": ("أخي", "m"),
           "sister": ("أختي", "f"), "grandmother": ("جدتي", "f"), "grandfather": ("جدي", "m"), "grandson": ("حفيدي", "m"),
           "granddaughter": ("حفيدتي", "f"), "mother-in-law": ("والدة زوجتي|والدة زوجي", "f"),
           "father-in-law": ("والد زوجتي|والد زوجي", "m"), "sister-in-law": ("أخت زوجتي|أخت زوجي", "f"),
           "brother-in-law": ("أخو زوجتي|أخو زوجي", "m"), "aunt": ("عمتي", "f"), "uncle": ("عمي", "m"),
           "niece": ("ابنة أخي", "f"), "nephew": ("ابن أخي", "m"), "cousin": ("ابنة عمي", "f")}


def _rel(x):
    forms = x.rel.split("|")
    return forms[0] if len(forms) == 1 else x.g(forms[0], forms[1])


CASE = {
    "accrual": lambda x: ("رصيد الإجازة السنوية", [
        "كم يومًا من الإجازة السنوية أستحق في السنة حاليًا؟ أظن أن الرصيد زاد في وقت ما.",
        "سؤال سريع: كم يبلغ رصيد إجازتي السنوية في السنة حاليًا؟"]),
    "intro-end": lambda x: ("فترة التجربة", [
        f"بدأت العمل في {x.hire}. ما آخر يوم في فترة التجربة الخاصة بي؟ أريد حجز رحلة بعد انتهائها."]),
    "bereavement": lambda x: ("إجازة الوفاة", [
        f"{'توفي' if x.rel_g == 'm' else 'توفيت'} {_rel(x)} في عطلة نهاية الأسبوع. كم يومًا من إجازة الوفاة يحق لي؟"]),
    "parental-birth": lambda x: ("إجازة الوالدين", [
        f"أنا حامل، وموعد الولادة المتوقع هو {x.due}. ما مدة إجازة الوالدين المدفوعة التي أحصل عليها؟"]),
    "parental-partner": lambda x: ("إجازة الوالدين", [
        f"موعد ولادة زوجتي المتوقع هو {x.due}. كم أسبوعًا من إجازة الوالدين المدفوعة أحصل عليها؟"]),
    "parental-adopt": lambda x: ("إجازة الوالدين", [
        f"نحن بصدد تبنّي طفل، وموعد انضمامه إلينا هو {x.due}. ما مدة إجازة الوالدين التي أحصل عليها؟"]),
    "jury": lambda x: ("خدمة هيئة المحلفين", [
        "وصلني استدعاء لهيئة المحلفين في الشهر القادم. كم يومًا مدفوعًا تبقّى لي هذا العام لخدمة هيئة المحلفين؟"]),
    "tuition": lambda x: ("استرداد الرسوم الدراسية", [
        "كم يمكنني أن أسترد بعدُ من الرسوم الدراسية هذا العام؟ سأسجّل في دورة الربيع."]),
    "sick-balance": lambda x: ("الإجازة المرضية", ["كم يومًا تبقّى لي من الإجازة المرضية؟"]),
}
ESCALATION = {
    "employee-relations": [("طلب ترتيبات خاصة في العمل",
                            "أعاني من مشكلة في الظهر، ونصحني الطبيب باستخدام مكتب قابل لتعديل الارتفاع وتقليل ساعات حمل "
                            "الأثقال. بمن أتواصل وما المستندات المطلوبة؟"),
                           ("مشكلة مع مشرفي", "يكرر مشرفي تعليقاته على لهجتي أمام الفريق. أريد تقديم شكوى رسمية.")],
    "payroll": [("نقص في الراتب", "لم يتضمن راتبي الأخير 6 ساعات عملتها يوم السبت. هل يمكن تصحيح ذلك؟"),
                ("نسخة من W-2", "أحتاج إلى نسخة أخرى من نموذج W-2 لعام 2026، فلم أجد النسخة التي وصلتني بالبريد.")],
    "benefits": [("إضافة مولودي إلى التأمين", "رُزقت بابن الأسبوع الماضي، وأريد إضافته إلى تأميني الصحي وتأمين الأسنان."),
                 ("تعديل 401(k)", "أريد تغيير نسبة اشتراكي في 401(k) والانتقال إلى خطة أسنان تشمل تقويم الأسنان.")],
}
OLD_CASE = ("جدول العطلات", "مرحبًا، هل يوم الرؤساء عطلة مدفوعة الأجر هذا العام؟")


def case_body(question, x):
    return f"مرحبًا،\n\n{question}\n\nشكرًا،\n{x.sign}"


MEETING = {"hr-orientation": lambda ref: "جلسة تعريفية بالموارد البشرية",
           "manager-1on1": lambda ref: f"لقاء فردي مع {ref}",
           "buddy-intro": lambda ref: f"تعرّف على زميلك المرافق: {ref}"}

HANDBOOK_FOLDER = "دليل-الموظفين"
NOTES_FOLDER = "ملاحظات-المقابلات"
HANDBOOK_FILE = {"benefits-summary": "ملخص-المزايا.md",
                 "hiring-and-interview-policy": "سياسة-التوظيف-والمقابلات.md",
                 "hr-help-desk-guide": "دليل-مكتب-مساعدة-الموارد-البشرية.md",
                 "leave-and-holiday-policy": "سياسة-الإجازات-والعطلات.md",
                 "offboarding-checklist": "قائمة-إجراءات-انتهاء-الخدمة.md",
                 "onboarding-checklist": "قائمة-إجراءات-التعيين.md",
                 "timekeeping-and-pay-policy": "سياسة-الدوام-والعمل-الإضافي-والأجور.md"}
DESK_EXAMPLES = ("18 يومًا", "4 أسابيع", "1250.00 دولار")
YES_NO = ("نعم", "لا")

REQUEST = {
    "panel-schedule": [
        lambda x: f"هل يمكنك تحديد موعد مقابلة اللجنة {'للمرشحَين' if x.n > 1 else x.g('للمرشح', 'للمرشحة')} {x.who} لوظيفة "
                  f"{x.title} ({x.req})؟ وصلتنا أوقات التوفر "
                  f"بالفعل عبر رابط الجدولة. اليوم {x.today}.",
        lambda x: f"يُرجى جدولة مقابلة اللجنة الحضورية {'للمرشحَين' if x.n > 1 else x.g('للمرشح', 'للمرشحة')} {x.who} — "
                  f"وظيفة {x.title}، طلب التوظيف {x.req}. أوقات التوفر مسجلة في النظام. اليوم {x.today}.",
        lambda x: f"{'وصلت طلبات' if x.n > 1 else 'وصل طلب'} {x.who} إلى مرحلة مقابلة اللجنة في {x.req} ({x.title}). "
                  f"هل يمكنك جدولة {'المقابلتين' if x.n > 1 else 'المقابلة'}؟ اليوم {x.today}.",
    ],
    "screening": [
        lambda x: f"هل يمكنك فرز الطلبات الجديدة لوظيفة {x.title} ({x.req})؟ من يستوفي المتطلبات ينتقل إلى المقابلة الهاتفية، "
                  f"ونعتذر للباقين. اليوم {x.today}.",
        lambda x: f"وصلت دفعة جديدة من المتقدمين على {x.req} ({x.title}). يُرجى فرزهم: المؤهلون إلى المقابلات الهاتفية، "
                  f"والآخرون يُرفضون. اليوم {x.today}.",
        lambda x: f"أتولى التوظيف على {x.req} ({x.title}). هل يمكنك إجراء الفرز الأولي لكل من تقدّم مؤخرًا، ونقل المؤهلين إلى "
                  f"المقابلة الهاتفية ورفض غير المؤهلين؟ اليوم {x.today}.",
    ],
    "sourcing": [
        lambda x: f"نحتاج إلى مرشحين أكثر لوظيفة {x.title} ({x.req}). هل يمكنك البحث في قاعدة المواهب لدينا عن أشخاص مناسبين "
                  f"والتواصل معهم؟ اليوم {x.today}.",
        lambda x: f"يُرجى استقطاب مرشحين لـ{x.req} ({x.title}) من قاعدة المواهب وإرسال رسائل التواصل إلى الأشخاص المناسبين. "
                  f"اليوم {x.today}.",
        lambda x: f"هل يمكنك اختيار بعض المرشحين لوظيفة {x.title} ({x.req}) من قاعدة المواهب والتواصل معهم؟ اليوم {x.today}.",
    ],
    "debrief": [
        lambda x: f"انتهت مقابلة اللجنة مع {x.cand} ({x.title}، {x.req})، وأرسل لي المحاورون ملاحظاتهم وهي في مجلد "
                  f"«{x.folder}». هل يمكنك إدخال بطاقات التقييم في النظام ونقل {x.ref} إلى المرحلة المناسبة؟ اليوم {x.today}.",
        lambda x: f"يُرجى إنهاء تقييم مقابلة اللجنة مع {x.cand} على {x.req}. ملاحظات المحاورين الذين لم يملؤوا بطاقات "
                  f"التقييم موجودة في مجلد «{x.folder}». اليوم {x.today}.",
    ],
    "leave-requests": [
        lambda x: f"هل يمكنك مراجعة طلبات الإجازة المعلّقة في {x.dept}؟ يحتاج كل طلب إلى موافقة أو رفض. اليوم {x.today}.",
        lambda x: f"يُرجى إنهاء طلبات الإجازة المعلّقة في {x.dept}. اليوم {x.today}.",
        lambda x: f"أحتاج إلى البتّ في طلبات الإجازة المفتوحة في {x.dept} قبل نهاية الدوام. هل يمكنك المرور عليها واحدًا "
                  f"تلو الآخر؟ اليوم {x.today}.",
    ],
    "policy-question": [
        lambda x: f"توجد بضعة أسئلة مفتوحة في قائمة طلبات الموارد البشرية. هل يمكنك الإجابة عنها؟ اليوم {x.today}.",
        lambda x: f"يُرجى معالجة طلبات الموارد البشرية المفتوحة، والإجابة عمّا يغطيه دليل الموظفين. اليوم {x.today}.",
        lambda x: f"هل يمكنك إغلاق أسئلة الموظفين المفتوحة في طلبات الموارد البشرية قبل نهاية الدوام؟ اليوم {x.today}.",
    ],
    "timesheet-review": [
        lambda x: f"وصلت كشوف دوام {x.dept} عن فترة الرواتب التي انتهت في {x.end}. هل يمكنك مراجعتها واعتمادها؟ "
                  f"اليوم {x.today}.",
        lambda x: f"يُرجى مراجعة كشوف الدوام المقدّمة من {x.dept} للفترة من {x.start_iso} إلى {x.end_iso}، ومعالجة كل ما ينتج "
                  f"عن المراجعة. اليوم {x.today}.",
    ],
    "overtime-pay": [
        lambda x: f"تُقفل رواتب الفترة من {x.start_iso} إلى {x.end_iso} هذا الأسبوع. هل يمكنك حساب العمل الإضافي في {x.dept} "
                  f"من كشوف الدوام المعتمدة وإضافته إلى مسير الرواتب؟ اليوم {x.today}.",
        lambda x: f"يُرجى حساب العمل الإضافي في {x.dept} عن فترة الرواتب المنتهية في {x.end} وإدراجه في مسودة مسير الرواتب. "
                  f"اليوم {x.today}.",
    ],
    "onboarding": [
        lambda x: f"{x.g('ينضم', 'تنضم')} {x.name} إلى {x.dept} يوم {x.start} بوظيفة {x.title}"
                  f"{x.g(' وسيدير فريقًا', ' وستدير فريقًا') if x.lead else ''}. هل يمكنك تنفيذ قائمة إجراءات التعيين؟ "
                  f"اليوم {x.today}.",
        lambda x: f"{x.g('موظف جديد', 'موظفة جديدة')}: {x.name}، {x.title}، {x.dept}، أول يوم عمل {x.start_short}"
                  f"{x.g(' (يعمل عن بُعد بالكامل)', ' (تعمل عن بُعد بالكامل)') if x.remote else ''}. يُرجى إنجاز كل بنود "
                  f"قائمة إجراءات التعيين. اليوم {x.today}.",
    ],
    "offboarding-discharge": [
        lambda x: f"اضطررنا إلى إنهاء خدمة {x.name} من {x.dept} اعتبارًا من نهاية دوام اليوم، فاليوم هو آخر يوم عمل "
                  f"{x.g('له', 'لها')}. هل يمكنك تولّي إجراءات انتهاء الخدمة؟ تاريخ اليوم: {x.today}.",
        lambda x: f"تقرر فصل {x.name} ({x.dept}) اعتبارًا من نهاية دوام اليوم، وهذا آخر يوم عمل {x.g('له', 'لها')}. "
                  f"يُرجى تنفيذ إجراءات انتهاء الخدمة. تاريخ اليوم: {x.today}.",
    ],
    "offboarding-resign": [
        lambda x: f"{x.g('استقال', 'استقالت')} {x.name} من {x.dept}. {x.g('قدّم', 'قدّمت')} {x.ref} إشعار الاستقالة في "
                  f"{x.notice}، وآخر يوم عمل هو {x.last}. يُرجى إنجاز إجراءات انتهاء الخدمة. اليوم {x.today}.",
        lambda x: f"استقالة تحتاج إلى معالجة: {x.name}، {x.dept}. ورد الإشعار في {x.notice}، وآخر يوم عمل {x.last_short}. "
                  f"هل يمكنك تنفيذ إجراءات انتهاء الخدمة؟ اليوم {x.today}.",
    ],
}
