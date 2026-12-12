"""Textes en français (France) du monde People Ops. L'interface est celle de l10n/en.py : mêmes noms, mêmes clés
(anglaises, jamais modifiées) ; seules les valeurs sont écrites en français.

Conventions : vouvoiement dans les demandes ; espace fine insécable (U+202F) avant ; ? ! et espace insécable
(U+00A0) avant : et à l'intérieur des « guillemets » ; dates « lundi 4 janvier 2027 » ; accord en genre par x.g(m, f).
Les identifiants machine (codes, numéros, États, bureaux, fuseaux) restent en ASCII et ne figurent pas ici.
"""

import unicodedata

CODE = "fr"

# ------------------------------------------------------------------ people
FIRST = [("Émilie", "f"), ("Chloé", "f"), ("Léa", "f"), ("Camille", "f"), ("Inès", "f"), ("Manon", "f"),
         ("Hélène", "f"), ("Céline", "f"), ("Mélanie", "f"), ("Margaux", "f"), ("Zoé", "f"), ("Anaïs", "f"),
         ("Aurélie", "f"), ("Élodie", "f"), ("Sophie", "f"), ("Nathalie", "f"), ("Clémence", "f"), ("Amélie", "f"),
         ("Noémie", "f"), ("Gaëlle", "f"), ("Océane", "f"), ("Laëtitia", "f"), ("Yasmina", "f"), ("Fatoumata", "f"),
         ("Samira", "f"), ("Aïcha", "f"), ("Maëlle", "f"), ("Juliette", "f"), ("Agathe", "f"), ("Solène", "f"),
         ("Linh", "f"), ("Bérénice", "f"), ("Marie-Claire", "f"), ("Sarah", "f"),
         ("Lucas", "m"), ("Théo", "m"), ("Hugo", "m"), ("Jérôme", "m"), ("Sébastien", "m"), ("François", "m"),
         ("Benoît", "m"), ("Grégoire", "m"), ("Thibault", "m"), ("Raphaël", "m"), ("Gaël", "m"), ("Loïc", "m"),
         ("Mehdi", "m"), ("Karim", "m"), ("Youssef", "m"), ("Mamadou", "m"), ("Moussa", "m"), ("Rémi", "m"),
         ("Antoine", "m"), ("Julien", "m"), ("Nicolas", "m"), ("Étienne", "m"), ("Cédric", "m"), ("Frédéric", "m"),
         ("Mathis", "m"), ("Valentin", "m"), ("Bilal", "m"), ("Kévin", "m"), ("Quentin", "m"), ("Adrien", "m"),
         ("Jean-Baptiste", "m"), ("Thomas", "m"), ("Minh", "m"), ("Erwan", "m"), ("Joël", "m")]
LAST = ["Lefèvre", "Moreau", "Dubois", "Girard", "Fournier", "Mercier", "Bonnet", "Lambert", "Rousseau", "Fontaine",
        "Chevalier", "Gauthier", "Perrin", "Morel", "Garnier", "Faure", "Rivière", "Brunet", "Ménard", "Lemaître",
        "Prévost", "Lacroix", "Delaunay", "Le Gall", "Le Goff", "N'Diaye", "Benali", "Haddad", "Bouzid", "Traoré",
        "Diallo", "Keïta", "Nguyen", "Tran", "Da Silva", "Ferreira", "Kowalski", "Hoarau", "Cohen", "Béchard",
        "Leclerc", "Mathieu", "Roche", "Lécuyer", "Boyer", "Payet", "Saïdi", "Châtelain"]

_LIGATURES = str.maketrans({"œ": "oe", "Œ": "Oe", "æ": "ae", "Æ": "Ae"})


def _ascii(text):
    s = unicodedata.normalize("NFKD", text.translate(_LIGATURES))
    return "".join(ch for ch in s if not unicodedata.combining(ch))


def person(rng):
    """Une personne fictive. name : tel que le SIRH l'enregistre ; email : partie locale en ASCII (sans accents) ;
    ref et sign : le prénom, comme entre collègues."""
    given, gender = rng.choice(FIRST)
    family = rng.choice(LAST)
    name = f"{given} {family}"
    local = f"{_ascii(given).lower()}.{_ascii(family).lower().replace(' ', '').replace(chr(39), '')}"
    return {"name": name, "gender": gender, "email": local, "ref": given, "sign": given}


def honor(name):
    return name


def join(names):
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " et " + names[-1]


def slug(name):
    return unicodedata.normalize("NFC", name.lower().replace("'", "").replace(" ", "-"))


_VOWELS = set("aeiouhàâäéèêëîïôöùûüœæ")


def _de(text):
    """« de » avec élision devant voyelle ou h muet : de Lucas, d'Émilie, d'agent d'entrepôt."""
    return ("d'" if text[:1].lower() in _VOWELS else "de ") + text


def _lc(title):
    """Un intitulé de poste en minuscule initiale dans une phrase (sauf sigle : QA, RH...)."""
    return title[:1].lower() + title[1:] if len(title) > 1 and title[1].islower() else title


# ------------------------------------------------------------------- dates
MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre",
          "novembre", "décembre"]
WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
_MONTHS_ABBR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]
_WEEKDAYS_ABBR = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."]


def _day(day):
    return "1er" if day.day == 1 else str(day.day)


def long_date(day, weekday=True):
    text = f"{_day(day)} {MONTHS[day.month - 1]} {day.year}"
    return f"{WEEKDAYS[day.weekday()]} {text}" if weekday else text


def short_date(day):
    return f"{_WEEKDAYS_ABBR[day.weekday()]} {_day(day)} {_MONTHS_ABBR[day.month - 1]}"


# ------------------------------------------------------- company vocabulary
DEPT = {"Executive": "Direction générale", "Engineering": "Ingénierie", "Finance": "Finance", "Sales": "Ventes",
        "Customer Support": "Support client", "Warehouse Operations": "Logistique",
        "People": "Ressources humaines", "Marketing": "Marketing"}

TITLE = {
    "Chief Executive Officer": "Directeur général",
    "Director of Engineering": "Directeur de l'ingénierie",
    "Engineering Manager": "Responsable ingénierie",
    "Software Engineer": "Ingénieur logiciel",
    "Senior Software Engineer": "Ingénieur logiciel senior",
    "Data Engineer": "Ingénieur data",
    "QA Engineer": "Ingénieur QA",
    "Software Engineer II": "Ingénieur logiciel II",
    "Senior Data Engineer": "Ingénieur data senior",
    "IT Support Technician": "Technicien support informatique",
    "Controller": "Contrôleur financier",
    "Accounting Manager": "Responsable comptable",
    "Accountant": "Comptable",
    "Senior Accountant": "Comptable senior",
    "Payroll Specialist": "Gestionnaire de paie",
    "Financial Analyst": "Analyste financier",
    "VP of Sales": "Directeur commercial",
    "Sales Manager": "Responsable des ventes",
    "Inside Sales Representative": "Commercial sédentaire",
    "Sales Development Representative": "Chargé de développement commercial",
    "Director of Customer Support": "Directeur du support client",
    "Support Manager": "Responsable support",
    "Support Specialist": "Spécialiste support",
    "Senior Support Specialist": "Spécialiste support senior",
    "Customer Support Specialist": "Chargé de support client",
    "Director of Operations": "Directeur des opérations",
    "Warehouse Manager": "Responsable d'entrepôt",
    "Warehouse Associate": "Agent d'entrepôt",
    "Forklift Operator": "Cariste",
    "Shipping Clerk": "Agent d'expédition",
    "Shift Lead": "Chef de poste",
    "Delivery Driver": "Chauffeur-livreur",
    "Head of People": "Directeur des ressources humaines",
    "HR Manager": "Responsable RH",
    "HR Business Partner": "Partenaire RH",
    "Recruiter": "Chargé de recrutement",
    "HR Coordinator": "Coordinateur RH",
    "Director of Marketing": "Directeur marketing",
    "Marketing Manager": "Responsable marketing",
    "Marketing Specialist": "Chargé de marketing",
    "Content Strategist": "Chargé de stratégie de contenu",
}

COMPETENCY = {
    "Safety awareness": "Sens de la sécurité", "Reliability": "Fiabilité", "Teamwork": "Travail en équipe",
    "Problem solving": "Résolution de problèmes", "Customer empathy": "Empathie client",
    "Written communication": "Communication écrite", "Troubleshooting": "Dépannage",
    "Ownership": "Sens des responsabilités", "Technical accounting": "Comptabilité technique",
    "Attention to detail": "Souci du détail", "Communication": "Communication", "Judgment": "Discernement",
    "Technical depth": "Expertise technique", "Collaboration": "Collaboration", "Customer service": "Service client",
    "Time management": "Gestion du temps", "Payroll knowledge": "Connaissance de la paie",
    "Confidentiality": "Confidentialité", "Resilience": "Résilience", "Coachability": "Ouverture au feedback",
    "Organization": "Organisation", "Data modeling": "Modélisation des données", "Creativity": "Créativité",
    "Analytics": "Analyse de données",
}

KNOCKOUT = {
    "Can you lift up to 50 pounds?": "Pouvez-vous soulever des charges allant jusqu'à 50 livres (environ 23 kg) ?",
    "Can you work weekend shifts?": "Pouvez-vous travailler le week-end ?",
    "Are you available for shifts between 07:00 and 19:00 Central time?":
        "Êtes-vous disponible pour des créneaux entre 7 h et 19 h, heure du Centre des États-Unis ?",
    "Do you have a clean driving record for the last 3 years?":
        "Votre dossier de conduite est-il vierge sur les 3 dernières années ?",
    "Can you be on call one weekend a month?": "Pouvez-vous assurer une astreinte un week-end par mois ?",
    "Are you comfortable making 60 outbound calls a day?":
        "Êtes-vous à l'aise pour passer 60 appels sortants par jour ?",
}

HEADLINE = {
    "Warehouse associate": "Agent d'entrepôt", "Order picker": "Préparateur de commandes", "Forklift operator": "Cariste",
    "Inventory clerk": "Gestionnaire de stocks", "Customer support specialist": "Chargé de support client",
    "Help desk agent": "Agent helpdesk", "Customer service representative": "Conseiller clientèle",
    "Senior accountant": "Comptable senior", "Staff accountant": "Comptable", "Accounting analyst": "Analyste comptable",
    "Software engineer": "Ingénieur logiciel", "Backend engineer": "Développeur back-end",
    "Full-stack developer": "Développeur full-stack", "Delivery driver": "Chauffeur-livreur",
    "Truck driver": "Chauffeur poids lourd", "Route driver": "Chauffeur-livreur en tournée",
    "Payroll specialist": "Gestionnaire de paie", "Payroll administrator": "Administrateur paie",
    "Payroll coordinator": "Coordinateur paie", "IT support technician": "Technicien support informatique",
    "Desktop support specialist": "Technicien support poste de travail", "Help desk technician": "Technicien helpdesk",
    "Sales development representative": "Chargé de développement commercial",
    "Inside sales representative": "Commercial sédentaire", "Business development rep": "Business developer",
    "Data engineer": "Ingénieur data", "Analytics engineer": "Ingénieur analytics",
    "Data platform engineer": "Ingénieur plateforme data", "Marketing specialist": "Chargé de marketing",
    "Digital marketing coordinator": "Coordinateur marketing digital", "Content marketer": "Rédacteur marketing de contenu",
}

# Les noms de produits et de normes (Zendesk, GAAP, Python, W-2...) restent tels quels.
SKILL = {
    "inventory": "gestion des stocks", "forklift": "chariot élévateur", "picking": "préparation de commandes",
    "shipping": "expédition", "RF scanner": "terminal RF", "Zendesk": "Zendesk", "live chat": "chat en direct",
    "phone support": "support téléphonique", "returns": "gestion des retours", "GAAP": "GAAP",
    "month-end close": "clôture mensuelle", "reconciliations": "rapprochements", "NetSuite": "NetSuite",
    "Python": "Python", "Go": "Go", "PostgreSQL": "PostgreSQL", "distributed systems": "systèmes distribués",
    "route planning": "planification de tournées", "DOT compliance": "conformité DOT", "box truck": "camion porteur",
    "tractor-trailer": "semi-remorque", "ADP": "ADP", "multi-state payroll": "paie multi-États",
    "garnishments": "saisies sur salaire", "year-end W-2": "W-2 de fin d'année", "Windows": "Windows",
    "macOS": "macOS", "Active Directory": "Active Directory", "hardware repair": "réparation de matériel",
    "cold calling": "prospection téléphonique", "Salesforce": "Salesforce", "prospecting": "prospection",
    "email sequences": "séquences d'e-mails", "SQL": "SQL", "dbt": "dbt", "Spark": "Spark", "Airflow": "Airflow",
    "SEO": "SEO", "email marketing": "e-mailing", "Google Analytics": "Google Analytics",
    "copywriting": "rédaction publicitaire",
}

SEAT = {"Hiring manager": "Manager recruteur", "Functional interviewer": "Évaluateur métier",
        "Cross-functional interviewer": "Évaluateur transverse", "Interviewer": "Évaluateur {k}"}

EVENT = {"Team sync": "Point d'équipe", "1:1": "Point individuel", "Planning": "Planification",
         "Vendor call": "Appel fournisseur", "Project review": "Revue de projet", "Focus time": "Temps de concentration",
         "Training": "Formation", "Customer call": "Appel client", "Budget review": "Revue budgétaire",
         "Standup": "Stand-up"}

LABELS = {"out_of_office": "Absence ({type})",
          "leave_types": {"vacation": "congés payés", "sick": "maladie", "bereavement": "décès d'un proche",
                          "jury-duty": "fonction de juré", "parental": "congé parental"},
          "interview": "Entretien ({kind}) : {name}",
          "interview_kinds": {"panel": "jury", "phone-screen": "téléphonique"}}

PAY_NOTE = {"BONUS-PROD": "Prime de production hebdomadaire", "BONUS-SPOT": "Prime exceptionnelle"}

LEAVE_REASON = {
    "vacation": ["Voyage en famille", "Visite chez mes parents", "Déménagement", "Mariage d'une amie",
                 "Week-end prolongé", "Vacances scolaires des enfants", "Quelques jours à la mer", "Raisons personnelles"],
    "sick": ["Rendez-vous chez le médecin", "Grippe", "Chirurgie dentaire", "Suivi après une intervention",
             "Pas en forme"],
    "jury-duty": ["Convocation de juré (copie envoyée aux RH)", "Convocation pour siéger comme juré"],
}

# ------------------------------------------------------ interview debrief
# Ces libellés doivent figurer à l'identique dans la politique de recrutement (HIRE-5.1).
RATING = {4: "Dépasse les attentes", 3: "Répond aux attentes", 2: "Répond partiellement aux attentes",
          1: "Ne répond pas aux attentes"}
REC = {"strong-hire": "Très favorable", "hire": "Favorable", "no-hire": "Défavorable",
       "strong-no-hire": "Très défavorable"}
COMMENT = {4: ["Nettement au-dessus du niveau attendu.", "L'une des meilleures réponses que j'aie entendues sur ce point.",
               "Excellent, avec des exemples concrets."],
           3: ["Solide, avec de bons exemples.", "Au niveau attendu, sans avoir besoin de relances.",
               "Bien, rien d'inquiétant."],
           2: ["A eu besoin de beaucoup de relances.", "Quelques lacunes ; les réponses sont restées générales.",
               "Inégal : des passages solides, d'autres un peu minces."],
           1: ["N'a pas su donner d'exemple concret qui tienne.", "Bien en deçà de ce que le poste exige.",
               "En difficulté du début à la fin."]}


def note(style, x):
    """Le compte rendu d'un membre du jury, dans l'un des trois styles (0, 1, 2)."""
    lines = []
    if style == 0:
        lines += [f"# Compte rendu d'entretien avec jury : {x.cand}", "", f"Membre du jury : {x.who}",
                  f"Date : {x.day_long}", "", "Évaluation par compétence", ""]
        lines += [f"- {c} : {n} ({w}). {t}" for c, n, w, t in x.rows]
        lines += ["", f"Recommandation : {x.rec}"]
    elif style == 1:
        lines += [f"{x.cand} – jury, {x.day_short}", f"Compte rendu {_de(x.who)}", ""]
        lines += [f"{c} — {w}. {t}" for c, n, w, t in x.rows]
        lines += ["", f"Avis global : {x.rec.lower()}."]
    else:
        lines += [f"## {x.cand} — entretien avec jury ({x.day_long})", f"_Membre du jury : {x.who}_", "",
                  "| Compétence | Note | Commentaire |", "| --- | --- | --- |"]
        lines += [f"| {c} | {n} – {w} | {t} |" for c, n, w, t in x.rows]
        lines += ["", f"**Recommandation :** {x.rec}"]
    return "\n".join(lines) + "\n"


# ------------------------------------------------------------- HR cases
BEREAVE = {"wife": ("femme", "f"), "husband": ("mari", "m"), "partner": ("compagnon", "m"), "son": ("fils", "m"),
           "daughter": ("fille", "f"), "mother": ("mère", "f"), "father": ("père", "m"),
           "brother": ("frère", "m"), "sister": ("sœur", "f"), "grandmother": ("grand-mère", "f"),
           "grandfather": ("grand-père", "m"), "grandson": ("petit-fils", "m"), "granddaughter": ("petite-fille", "f"),
           "mother-in-law": ("belle-mère", "f"), "father-in-law": ("beau-père", "m"),
           "sister-in-law": ("belle-sœur", "f"), "brother-in-law": ("beau-frère", "m"), "aunt": ("tante", "f"),
           "uncle": ("oncle", "m"), "niece": ("nièce", "f"), "nephew": ("neveu", "m"), "cousin": ("cousine", "f")}


def _bereavement(x):
    feminine = x.rel_g == "f"
    possessive = "Ma" if feminine and x.rel[:1].lower() not in _VOWELS else "Mon"
    died = "décédée" if feminine else "décédé"
    return ("Congé pour décès", [
        f"{possessive} {x.rel} est {died} ce week-end. Combien de jours de congé pour décès puis-je prendre ?"])


CASE = {
    "accrual": lambda x: ("Acquisition des congés payés", [
        "Combien de jours de congés payés est-ce que j'acquiers par an en ce moment ? Il me semble que ça a augmenté "
        "à un moment donné.",
        "Petite question : quel est actuellement mon droit annuel en jours de congés payés ?"]),
    "intro-end": lambda x: ("Fin de période d'essai", [
        f"J'ai été {x.g('embauché', 'embauchée')} le {x.hire}. Quel est le dernier jour de ma période d'essai ? "
        f"J'aimerais réserver un voyage une fois qu'elle sera terminée."]),
    "bereavement": _bereavement,
    "parental-birth": lambda x: ("Congé parental", [
        f"Je suis enceinte et mon accouchement est prévu le {x.due}. À combien de congé parental rémunéré "
        f"aurai-je droit ?"]),
    "parental-partner": lambda x: ("Congé parental", [
        f"Ma femme doit accoucher le {x.due}. Combien de semaines de congé parental rémunéré vais-je avoir ?"]),
    "parental-adopt": lambda x: ("Congé parental", [
        f"Nous adoptons un enfant et son arrivée au foyer est prévue le {x.due}. À combien de congé parental "
        f"ai-je droit ?"]),
    "jury": lambda x: ("Fonction de juré", [
        f"J'ai reçu une convocation pour être {x.g('juré', 'jurée')} le mois prochain. Combien de jours rémunérés "
        f"au titre de la fonction de juré me reste-t-il cette année ?"]),
    "tuition": lambda x: ("Remboursement des frais de formation", [
        "Quel montant de frais de formation puis-je encore me faire rembourser cette année ? Je m'inscris à un cours "
        "ce printemps."]),
    "sick-balance": lambda x: ("Jours de congé maladie", ["Combien de jours de congé maladie me reste-t-il ?"]),
}
ESCALATION = {
    "employee-relations": [("Demande d'aménagement de poste", "J'ai un problème de dos et mon médecin dit qu'il me "
                            "faut un bureau assis-debout et moins d'heures de port de charges. À qui dois-je "
                            "m'adresser et que dois-je envoyer ?"),
                           ("Problème avec mon responsable", "Mon responsable fait sans arrêt des remarques sur mon "
                            "accent devant toute l'équipe. Je souhaite le signaler.")],
    "payroll": [("Paie incomplète", "Les 6 heures que j'ai faites samedi n'apparaissent pas sur ma dernière paie. "
                 "Est-ce que ça peut être corrigé ?"),
                ("Copie du W-2", "J'ai besoin d'une nouvelle copie de mon W-2 2026, je ne retrouve pas celui qui m'a "
                 "été envoyé par courrier.")],
    "benefits": [("Ajouter mon nouveau-né à l'assurance", "Mon fils est né la semaine dernière et je dois l'ajouter à "
                  "ma couverture santé et dentaire."),
                 ("Modifier mon 401(k)", "Je voudrais modifier ma cotisation au 401(k) et passer à la formule "
                  "dentaire qui comprend l'orthodontie.")],
}
OLD_CASE = ("Calendrier des jours fériés", "Bonjour, est-ce que le Presidents' Day est un jour férié payé cette année ?")


def case_body(question, x):
    return f"Bonjour,\n\n{question}\n\nMerci d'avance,\n{x.sign}"


# ------------------------------------------------------- calendar titles
MEETING = {"hr-orientation": lambda ref: "Accueil RH",
           "manager-1on1": lambda ref: f"Point individuel avec {ref}",
           "buddy-intro": lambda ref: f"Rencontre avec votre binôme : {ref}"}

# ------------------------------------------------------------ workspace
HANDBOOK_FOLDER = "manuel-rh"
NOTES_FOLDER = "comptes-rendus-entretiens"
HANDBOOK_FILE = {"benefits-summary": "avantages-sociaux.md",
                 "hiring-and-interview-policy": "politique-recrutement-et-entretiens.md",
                 "hr-help-desk-guide": "guide-assistance-rh.md",
                 "leave-and-holiday-policy": "politique-congés-et-jours-fériés.md",
                 "offboarding-checklist": "check-list-départ.md",
                 "onboarding-checklist": "check-list-intégration.md",
                 "timekeeping-and-pay-policy": "politique-temps-de-travail-et-paie.md"}
DESK_EXAMPLES = ("18 jours", "4 semaines", "1250.00 USD")
YES_NO = ("oui", "non")


# ---------------------------------------------------------------- requests
def _panel_c(x):
    if x.n > 1:
        ready, ask = "sont prêts", "organiser leurs entretiens"
    else:
        ready, ask = x.g("est prêt", "est prête"), "l'organiser"
    return (f"{x.who} {ready} pour l'entretien avec le jury sur le poste {x.req} ({_lc(x.title)}). Pourriez-vous {ask} ? "
            f"Nous sommes le {x.today}.")


def _onboarding_a(x):
    role = f"en tant que {x.g('nouveau', 'nouvelle')} {_lc(x.title)}" if x.lead else f"au poste {_de(_lc(x.title))}"
    return (f"{x.name} arrive le {x.start} {role} au sein du service {x.dept}. Pourriez-vous dérouler la check-list "
            f"d'intégration pour {x.g('lui', 'elle')} ? Nous sommes le {x.today}.")


def _discharge_a(x):
    return (f"Nous avons dû nous séparer {_de(x.name)}, du service {x.dept}, avec effet à la fin de sa journée de travail "
            f"d'aujourd'hui : c'est donc son dernier jour. Pourriez-vous vous occuper du départ {_de(x.ref)} ? "
            f"Nous sommes le {x.today}.")


REQUEST = {
    "panel-schedule": [
        lambda x: f"Pourriez-vous organiser l'entretien avec le jury {_de(x.who)} pour notre poste {_de(_lc(x.title))} "
                  f"({x.req}) ? {'Les candidats ont déjà indiqué leurs' if x.n > 1 else x.g('Le candidat a', 'La candidate a') + ' déjà indiqué ses'} "
                  f"disponibilités via le lien de prise de rendez-vous. Nous sommes le {x.today}.",
        lambda x: f"Merci de planifier l'entretien sur site avec le jury pour {x.who} — {_lc(x.title)}, poste {x.req}. "
                  f"Les disponibilités sont dans le système. Nous sommes le {x.today}.",
        _panel_c,
    ],
    "screening": [
        lambda x: f"Pourriez-vous trier les nouvelles candidatures pour le poste {_de(_lc(x.title))} ({x.req}) ? Faites "
                  f"passer en entretien téléphonique ceux qui remplissent les conditions et refusez les autres. "
                  f"Nous sommes le {x.today}.",
        lambda x: f"Un lot de nouvelles candidatures est arrivé sur le poste {x.req} ({_lc(x.title)}). Merci de les trier : "
                  f"les profils qui conviennent passent en entretien téléphonique, les autres sont refusés. "
                  f"Nous sommes le {x.today}.",
        lambda x: f"Je m'occupe du recrutement sur le poste {x.req} ({_lc(x.title)}). Pourriez-vous faire un premier tri de "
                  f"toutes les nouvelles candidatures, faire avancer en entretien téléphonique ceux qui ont le profil "
                  f"et refuser les autres ? Nous sommes le {x.today}.",
    ],
    "sourcing": [
        lambda x: f"Il nous faut davantage de candidats pour le poste {_de(_lc(x.title))} ({x.req}). Pourriez-vous "
                  f"trouver dans notre vivier de talents des personnes qui correspondent et les contacter ? "
                  f"Nous sommes le {x.today}.",
        lambda x: f"Merci de sourcer des profils pour le poste {x.req} ({_lc(x.title)}) dans le vivier de talents et "
                  f"d'envoyer un message d'approche aux bonnes personnes. Nous sommes le {x.today}.",
        lambda x: f"Pourriez-vous sélectionner quelques candidats dans le vivier de talents pour notre poste "
                  f"{_de(_lc(x.title))} ({x.req}) et les contacter ? Nous sommes le {x.today}.",
    ],
    "debrief": [
        lambda x: f"L'entretien avec le jury pour {x.cand} ({_lc(x.title)}, {x.req}) a eu lieu et les évaluateurs m'ont "
                  f"envoyé leurs comptes rendus : ils sont dans {x.folder}/. Pourriez-vous saisir les grilles "
                  f"d'évaluation dans le système et faire passer {x.ref} à l'étape qui convient ? "
                  f"Nous sommes le {x.today}.",
        lambda x: f"Merci de finaliser le débrief du jury pour {x.g('le candidat', 'la candidate')} {x.cand} sur le "
                  f"poste {x.req}. Les comptes rendus des évaluateurs qui n'ont pas rempli leur grille sont dans le "
                  f"dossier {x.folder}. Nous sommes le {x.today}.",
    ],
    "leave-requests": [
        lambda x: f"Pourriez-vous traiter les demandes de congé en attente du service {x.dept} ? Approuvez ou refusez "
                  f"chacune d'elles. Nous sommes le {x.today}.",
        lambda x: f"Merci de vider la file des demandes d'absence en attente du service {x.dept}. "
                  f"Nous sommes le {x.today}.",
        lambda x: f"J'ai besoin que les demandes de congé en cours du service {x.dept} soient tranchées aujourd'hui "
                  f"({x.today}). Pourriez-vous vous en occuper ?",
    ],
    "policy-question": [
        lambda x: f"Il reste quelques questions ouvertes dans la file des tickets RH. Pourriez-vous y répondre ? "
                  f"Nous sommes le {x.today}.",
        lambda x: f"Merci de traiter les tickets RH ouverts et de répondre à ce que couvre le manuel. "
                  f"Nous sommes le {x.today}.",
        lambda x: f"Pourriez-vous clôturer aujourd'hui ({x.today}) les questions des salariés encore ouvertes dans nos "
                  f"tickets RH ?",
    ],
    "timesheet-review": [
        lambda x: f"Les feuilles de temps du service {x.dept} pour la période de paie qui s'est terminée le {x.end} "
                  f"sont arrivées. Pourriez-vous les vérifier et les approuver ? Nous sommes le {x.today}.",
        lambda x: f"Merci de vérifier les feuilles de temps soumises par le service {x.dept} pour la période du "
                  f"{x.start_iso} au {x.end_iso} et de traiter tout ce qui en ressort. Nous sommes le {x.today}.",
    ],
    "overtime-pay": [
        lambda x: f"La paie du {x.start_iso} au {x.end_iso} sera clôturée cette semaine. Pourriez-vous calculer les heures "
                  f"supplémentaires du service {x.dept} à partir de leurs feuilles de temps approuvées et les ajouter "
                  f"au traitement de paie ? Nous sommes le {x.today}.",
        lambda x: f"Merci de calculer les heures supplémentaires du service {x.dept} pour la période de paie se "
                  f"terminant le {x.end} et de les reporter dans le traitement de paie provisoire. "
                  f"Nous sommes le {x.today}.",
    ],
    "onboarding": [
        _onboarding_a,
        lambda x: f"{x.g('Nouvel arrivant', 'Nouvelle arrivante')} : {x.name}, {_lc(x.title)}, service {x.dept}, premier "
                  f"jour le {x.start_short}{' (en télétravail à 100 %)' if x.remote else ''}. Merci de faire tout ce "
                  f"qui figure sur la check-list d'intégration. Nous sommes le {x.today}.",
    ],
    "offboarding-discharge": [
        _discharge_a,
        lambda x: f"{x.name} (service {x.dept}) est {x.g('licencié', 'licenciée')} avec effet à la fin de la journée de "
                  f"travail d'aujourd'hui ; c'est son dernier jour. Merci de lancer la procédure de départ. Nous sommes le {x.today}.",
    ],
    "offboarding-resign": [
        lambda x: f"{x.name}, du service {x.dept}, a démissionné. {x.ref} a donné son préavis le {x.notice} "
                  f"et son dernier jour sera le {x.last}. Merci de vous occuper de son départ. "
                  f"Nous sommes le {x.today}.",
        lambda x: f"Démission à traiter : {x.name}, service {x.dept}. Démission reçue le {x.notice} ; dernier jour le "
                  f"{x.last_short}. Pourriez-vous gérer le départ de {x.g('ce salarié', 'cette salariée')} ? "
                  f"Nous sommes le {x.today}.",
    ],
}
