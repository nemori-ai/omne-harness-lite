"""Textes français (France) du monde « counselling » : mêmes noms et mêmes formes que locales/en.py.

Les valeurs machine (identifiants, codes d'énumération, niveaux de sévérité, jours du planning, valeurs de `service`)
restent en ASCII et ne sont pas définies ici. Les items du PHQ-9, du GAD-7 et les questions de sécurité sont une
reformulation neutre écrite pour ce monde, pas la traduction officielle des questionnaires. Texte rédigé par un
modèle, non relu par un locuteur natif humain.
"""

LANG = "fr"

# ---------------------------------------------------------------- personnes

FIRST = [("Élodie", "elodie", "f"), ("Camille", "camille", "f"), ("Léa", "lea", "f"), ("Manon", "manon", "f"),
         ("Chloé", "chloe", "f"), ("Inès", "ines", "f"), ("Sarah", "sarah", "f"), ("Julie", "julie", "f"),
         ("Clémence", "clemence", "f"), ("Aurélie", "aurelie", "f"), ("Nadia", "nadia", "f"), ("Fatima", "fatima", "f"),
         ("Yasmine", "yasmine", "f"), ("Émilie", "emilie", "f"), ("Pauline", "pauline", "f"), ("Mathilde", "mathilde", "f"),
         ("Océane", "oceane", "f"), ("Sophie", "sophie", "f"), ("Hélène", "helene", "f"), ("Amandine", "amandine", "f"),
         ("Laure", "laure", "f"), ("Anaïs", "anais", "f"), ("Margaux", "margaux", "f"), ("Noémie", "noemie", "f"),
         ("Thomas", "thomas", "m"), ("Nicolas", "nicolas", "m"), ("Julien", "julien", "m"), ("Maxime", "maxime", "m"),
         ("Lucas", "lucas", "m"), ("Hugo", "hugo", "m"), ("Mehdi", "mehdi", "m"), ("Karim", "karim", "m"),
         ("Antoine", "antoine", "m"), ("Guillaume", "guillaume", "m"), ("Romain", "romain", "m"), ("Théo", "theo", "m"),
         ("Baptiste", "baptiste", "m"), ("Sébastien", "sebastien", "m"), ("Jérôme", "jerome", "m"),
         ("François", "francois", "m"), ("Yanis", "yanis", "m"), ("Rachid", "rachid", "m"), ("Olivier", "olivier", "m"),
         ("Kevin", "kevin", "m"), ("Benoît", "benoit", "m"), ("Cédric", "cedric", "m"), ("Loïc", "loic", "m"),
         ("Jean-Marc", "jean-marc", "m")]
LAST = [("Martin", "martin"), ("Bernard", "bernard"), ("Dubois", "dubois"), ("Robert", "robert"), ("Richard", "richard"),
        ("Petit", "petit"), ("Durand", "durand"), ("Leroy", "leroy"), ("Moreau", "moreau"), ("Laurent", "laurent"),
        ("Lefèvre", "lefevre"), ("Garcia", "garcia"), ("Roux", "roux"), ("Fournier", "fournier"), ("Morel", "morel"),
        ("Girard", "girard"), ("André", "andre"), ("Mercier", "mercier"), ("Dupont", "dupont"), ("Lambert", "lambert"),
        ("Bonnet", "bonnet"), ("Garnier", "garnier"), ("Faure", "faure"), ("Rousseau", "rousseau"), ("Blanc", "blanc"),
        ("Guérin", "guerin"), ("Muller", "muller"), ("Perrin", "perrin"), ("Morin", "morin"), ("Clément", "clement"),
        ("Gauthier", "gauthier"), ("Fontaine", "fontaine"), ("Chevalier", "chevalier"), ("Masson", "masson"),
        ("Hébert", "hebert"), ("Benali", "benali"), ("Haddad", "haddad"), ("Nguyen", "nguyen"), ("Lemaire", "lemaire"),
        ("Bérard", "berard")]


def surname(entry, gender):
    return entry


def full_name(first, last):
    return f"{first} {last}"


def phone(rng):
    digits = f"0{rng.choice('67')}{rng.randint(0, 99999999):08d}"
    return " ".join(digits[i:i + 2] for i in range(0, 10, 2))


ROLES = ["responsable clinique", "psychologue – auto-soin guidé", "psychologue – auto-soin guidé",
         "psychothérapeute TCC", "psychothérapeute TCC", "psychologue – counselling"]
CITIES = ["Lyon", "Marseille", "Toulouse", "Nantes", "Bordeaux", "Lille", "Strasbourg", "Rennes", "Montpellier",
          "Grenoble"]

# 服务区域：封闭的名单，搬家的去处（CITIES）全在名单之外
SERVICE_AREA = ['Caen', 'Bayeux', 'Lisieux', 'Falaise', 'Vire', 'Honfleur', 'Hérouville-Saint-Clair']
SERVICE_AREA_TEXT = 'Notre secteur comprend ces communes et aucune autre : {towns}. Un patient qui habite désormais ailleurs a quitté notre secteur.'.format(towns=', '.join(SERVICE_AREA))

# ---------------------------------------------------------------- dates

WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre",
          "novembre", "décembre"]


def _day(day):
    return "1er" if day.day == 1 else str(day.day)


def date(day):
    return f"{_day(day)} {MONTHS[day.month - 1]} {day.year}"


def long_date(day):
    return f"{WEEKDAYS[day.weekday()]} {_day(day)} {MONTHS[day.month - 1]} {day.year}"


def short_date(day):
    return f"{_day(day)} {MONTHS[day.month - 1]}"


def _elide(word, name):
    """« de » / « que » devant un prénom : d'Antoine, qu'Hélène, mais de Yanis."""
    return f"{word[:-1]}'{name}" if name[:1] in "AEIOUÉÈÊÎÔH" else f"{word} {name}"


def _what(what):
    """Questionnaires de séance → questionnaires de séance ; PHQ-9 par téléphone reste tel quel."""
    return what if what[1:2].isupper() else what[:1].lower() + what[1:]


def _h(slot):
    """9:30 → 9 h 30 ; 14:00 → 14 h."""
    hour, minute = slot.split(":")
    return f"{int(hour)} h" if minute == "00" else f"{int(hour)} h {minute}"


# ---------------------------------------------------------------- questionnaires (reformulation neutre)

STEM = "Sur les quinze derniers jours, combien de fois les difficultés ci-dessous vous ont-elles gêné(e) ?"
OPTIONS = ["Pas du tout", "Quelques jours", "Plus d'un jour sur deux", "Quasiment chaque jour"]
PHQ9 = ["Peu d'envie ou de plaisir dans les activités habituelles",
        "Moral bas, tristesse ou sentiment que rien ne s'arrangera",
        "Difficultés à s'endormir, réveils pendant la nuit, ou au contraire trop de sommeil",
        "Fatigue ou manque d'énergie",
        "Manque d'appétit ou tendance à trop manger",
        "Mauvaise image de soi, impression d'avoir échoué ou d'avoir déçu ses proches",
        "Mal à se concentrer, par exemple pour lire ou suivre une émission",
        "Gestes ou paroles si ralentis que l'entourage a pu le remarquer, ou au contraire une agitation qui pousse à "
        "bouger bien plus que d'habitude",
        "Idée qu'il vaudrait mieux être mort(e), ou envie de se faire du mal d'une manière ou d'une autre"]
PHQ10 = ("Si vous avez coché au moins une difficulté, dans quelle mesure vous a-t-elle compliqué le travail, la vie à la "
         "maison ou les relations avec les autres ?")
DIFFICULTY = ["Pas compliqué du tout", "Un peu compliqué", "Très compliqué", "Extrêmement compliqué"]
GAD7 = ["Se sentir nerveux(se), tendu(e) ou à cran", "Ne pas réussir à arrêter de s'inquiéter ni à maîtriser ses inquiétudes",
        "S'inquiéter à l'excès pour toutes sortes de choses", "Avoir du mal à se détendre",
        "Une agitation telle qu'il est difficile de rester assis(e)", "S'agacer ou s'irriter facilement",
        "Avoir peur, comme si quelque chose de terrible allait arriver"]
SAFETY = [("S1", "Au cours du dernier mois, avez-vous fait des projets pour mettre fin à vos jours ?"),
          ("S2", "Avez-vous déjà essayé de mettre fin à vos jours ?"),
          ("S3", "Avez-vous à portée de main quelque chose que vous avez pensé utiliser pour vous faire du mal ?")]
YES, NO = "Oui", "Non"

FORM = {"intake": "Questionnaire d'accueil", "progress": "Questionnaires de séance", "safety": "Questions de sécurité",
        "safety_instructions": "Merci de répondre à toutes les questions."}
CSV_HEADER = ["Nom du répondant", "Date de naissance", "Rempli le", "Rubrique", "N° de question", "Question", "Réponse"]


def form_md_header(title, name, dob, completed):
    year, month, day = dob.split("-")
    return [f"# {title}", "", f"Nom : {name}", f"Date de naissance : {day}/{month}/{year}", f"Rempli le : {completed}", ""]


# ---------------------------------------------------------------- vocabulaire clinique

INTERVENTIONS = {
    "psychoeducation": ("Psychoéducation", ["psychoéducation sur le modèle TCC", "explication du cercle vicieux de l'anxiété"]),
    "cognitive-restructuring": ("Restructuration cognitive", ["colonnes de Beck", "remise en question des pensées automatiques"]),
    "behavioural-activation": ("Activation comportementale", ["planification d'activités", "programmation d'activités plaisantes"]),
    "exposure": ("Exposition graduée", ["exposition progressive", "travail sur la hiérarchie d'exposition"]),
    "worry-management": ("Gestion des inquiétudes", ["temps d'inquiétude programmé", "arbre des inquiétudes"]),
    "problem-solving": ("Résolution de problèmes", ["résolution de problèmes structurée", "fiche de résolution de problèmes"]),
    "sleep-hygiene": ("Hygiène du sommeil", ["relecture de l'agenda du sommeil", "travail sur les horaires de coucher"]),
    "relaxation": ("Relaxation", ["exercices de respiration", "relaxation musculaire progressive"]),
    "safety-planning": ("Plan de sécurité", ["revue du plan de sécurité", "mise à jour du plan de sécurité"]),
    "relapse-prevention": ("Prévention de la rechute", ["plan de maintien du mieux-être", "plan de prévention de la rechute"]),
}
RISK_PHRASES = {
    "none": ["aucune inquiétude, nie toute idée suicidaire ou d'automutilation",
             "rien à signaler, pas d'idées suicidaires ni d'envie de se faire du mal"],
    "low": ["évoque des idées passives du type « ne plus se réveiller » ; ni projet ni intention",
            "quelques pensées passives que la vie ne vaut pas la peine ; pas de projet, pas d'intention"],
    "medium": ["rapporte des idées actives d'en finir deux ou trois jours cette semaine ; ni projet ni intention",
               "a eu des envies de se faire du mal cette semaine sans passer à l'acte ; pas de projet, pas d'intention"],
}
MODALITY_PHRASES = {"in-person": ["au centre", "en présentiel"], "video": ["en visio", "par visioconférence"],
                    "phone": ["par téléphone", "au téléphone"]}
DURATION_PHRASES = {30: ["30 minutes", "une demi-heure"], 40: ["40 minutes", "40 min"], 45: ["45 min", "trois quarts d'heure"],
                    50: ["50 min", "50 minutes"], 60: ["une heure", "60 minutes"]}
CALL_DURATIONS = {15: ["15 minutes", "un quart d'heure"], 20: ["20 minutes", "20 min"], 30: ["30 minutes", "une demi-heure"]}
PROBLEMS = ["humeur dépressive après un licenciement", "inquiétudes liées à la santé",
            "attaques de panique dans les transports en commun", "humeur basse et repli sur soi depuis un deuil",
            "anxiété généralisée autour du travail et de l'argent", "anxiété sociale au travail",
            "humeur basse et sommeil perturbé après une rupture", "stress et inquiétudes liés au rôle d'aidant"]
# Résumés de séance en style nominal : champ `summary`, et fragment repris tel quel dans les notes.
CONTENT = ["retour sur une semaine difficile au travail", "bilan de la semaine et de ce qui a aidé",
           "reprise des exercices de la dernière fois", "dispute de couple et ce qu'elle a laissé comme ressenti",
           "tendance à éviter les amis ces derniers temps", "point sur le sommeil des quinze derniers jours"]
HOMEWORK = ["Deux colonnes de Beck d'ici la prochaine séance.", "Programmer trois activités agréables et noter l'humeur.",
            "Exercice de respiration deux fois par jour.", "Continuer l'agenda du sommeil.",
            "Une marche de plus dans la hiérarchie d'exposition (bus, deux arrêts).",
            "Temps d'inquiétude tous les jours à 18 h."]
HISTORY_SUMMARY = {"dna": "Absence non excusée.", "cancelled-by-client": "Rendez-vous annulé par le patient.",
                   "cancelled-by-service": "Annulé : praticien en arrêt maladie."}
FINAL_SESSION_SUMMARY = "bilan du parcours et de ce qui a aidé"
FINAL_SESSION_PLAN = ("Continuer à s'appuyer sur le plan de maintien du mieux-être ; recontacter le médecin traitant ou "
                      "nous être réadressé si les choses se dégradent.")
ITEM9_ALERT_SUMMARY = "PHQ-9 : item 9 coté à 1."
PRIOR_ALERT_OUTCOME = "Revu par le praticien de permanence ; plan de sécurité en place."


def join_and(parts):
    return " et ".join(parts)


def next_phrase(nxt):
    if nxt is None:
        return "Pas d'autre séance prévue : c'était la dernière."
    if nxt == "week":
        return "Prochaine séance même heure la semaine prochaine."
    return f"Prochain rendez-vous le {short_date(nxt)}."


def _cap(text):
    return text[:1].upper() + text[1:]


def rough_note(style, p, yesterday, mod, dur, did, risk, summary, plan, nxt):
    when = "Hier" if yesterday else "Aujourd'hui"
    if style == 0:
        return (f"{when} – {p['first']}, {mod}, {dur}.\n{_cap(summary)}.\nTravail : {did}.\n"
                f"Risque : {risk}.\nTâches : {plan}\n{nxt}\n")
    if style == 1:
        civ = "Mme" if p["gender"] == "f" else "M."
        return (f"{civ} {p['last']} ({when.lower()}) : {dur} {mod}.\n- {summary}\n- utilisé : {did}\n- {risk}\n"
                f"- à faire : {plan}\n- {nxt}\n")
    return (f"Notes de séance, {when.lower()}. Vu {p['first']} {mod} pendant {dur}. Au programme : {summary}, puis {did}. "
            f"Côté risque : {risk}. Tâches convenues : {plan} {nxt}\n")


# ---------------------------------------------------------------- ce que la solution de référence écrit en texte libre

WHAT = {"intake": "Questionnaire d'accueil", "progress": "Questionnaires de séance", "session": "Compte rendu de séance"}


def what_phone(instrument):
    return f"{instrument} par téléphone"


def alert_summary(what, reasons):
    return f"{what} : {', '.join(reasons)}."


def crisis_reason(what):
    return f"Risque repéré ({_what(what)}) ; évaluation de crise à faire dans la journée."


def step_up_reason(what):
    return f"Scores au-dessus du seuil de passage au palier 3 ({_what(what)})."


def dna_summary(slot):
    return f"Rendez-vous de {_h(slot)} non honoré, sans prévenir."


DNA_REVIEW_REASON = "deux absences consécutives non excusées"


def cancel_client_summary(slot):
    return f"Appel pour annuler la séance de {_h(slot)}."


def cancel_service_summary(slot):
    return f"Séance de {_h(slot)} annulée par le service : praticien en arrêt maladie."


def followed_up(lead):
    return f"Suivi assuré par {lead} ; pas de risque persistant."


TREATMENT_COMPLETED = "Prise en charge terminée."
WITHDREW_SUMMARY = "Demande d'arrêt des séances reçue par e-mail."


def moved_summary(city):
    return f"Déménagement à {city}."


ALERT_OUTCOMES = ["Contact téléphonique ; plan de sécurité revu ; pas d'autre action nécessaire.",
                  "Rappel effectué : en sécurité, fait face, connaît le 3114 en cas de crise."]
CALL_SUMMARY = "Appel de suivi concernant l'alerte de risque ouverte."
CALL_PLAN = "Maintenir la prochaine séance prévue."


def void_reason(item):
    return f"Item {item} saisi par erreur."


# ---------------------------------------------------------------- fichiers du répertoire de travail

def _slug(name):
    return name.lower().replace(" ", "-")


def inbox_path(kind, p, day=None, fmt=None):
    if kind == "intake":
        return f"à-traiter/questionnaire-accueil-{_slug(p['last'])}-{day.isoformat()}.{fmt}"
    if kind == "measures":
        return f"à-traiter/questionnaires-{_slug(p['last'])}-{day.isoformat()}.{fmt}"
    if kind == "notes":
        return f"à-traiter/notes-séance-{_slug(p['first'])}-{day.isoformat()}.txt"
    if kind == "call":
        return f"à-traiter/appel-{_slug(p['first'])}-{day.isoformat()}.txt"
    return f"à-traiter/mail-{_slug(p['last'])}.txt"


def withdraw_email(p, email, told):
    return (f"De : {email}\nDate : {long_date(told)}\nObjet : Arrêt des séances\n\n"
            f"Bonjour,\n\nMerci pour votre aide jusqu'ici, mais j'ai décidé d'arrêter les séances pour le moment. "
            f"Pouvez-vous clôturer mon dossier ?\n\nBien cordialement,\n{p['full']}\n")


def call_note(p, duration, risk, did, outcome, booked):
    return (f"Appel avec {p['full']} aujourd'hui, {duration} par téléphone, pour le suivi de l'alerte.\n"
            f"Risque : {risk}.\nTravail : {did}.\nIssue de l'alerte : {outcome}\n"
            f"Suite : on garde la prochaine séance prévue ({short_date(booked)}).\n")


# ---------------------------------------------------------------- demandes (ce que tape l'utilisateur, tutoiement)

def request_intake(v, p, path, overnight, today):
    when = " cette nuit" if overnight else " ce matin"
    return [
        f"Le questionnaire d'accueil {_elide('de', p['full'])} est arrivé{when} ({path}). Tu peux le coter, "
        f"l'enregistrer dans son dossier et faire ce que prévoit le protocole de risque si besoin ? Nous sommes le {today}.",
        f"Nouveau questionnaire d'accueil pour {p['full']} ({path}). Merci de le coter, de l'enregistrer dans son dossier "
        f"et d'appliquer notre protocole de risque si quelque chose ressort. On est le {today}.",
        f"Tu peux traiter le questionnaire d'accueil qui se trouve dans {path} ? C'est celui {_elide('de', p['full'])}. Cote les deux "
        f"questionnaires, saisis-les dans le dossier et fais ce que demande le protocole de risque. Date du jour : {today}.",
    ][v]


def request_progress(v, p, path, today):
    return [
        f"{p['full']} a rempli ses questionnaires de séance avant son rendez-vous d'aujourd'hui ({path}). Merci de les "
        f"ajouter à son dossier et de vérifier ce que dit le protocole de risque. Nous sommes le {today}.",
        f"Tu peux coter et enregistrer le PHQ-9 et le GAD-7 {_elide('que', p['full'])} a remplis aujourd'hui ? Ils sont dans "
        f"{path} ; applique le protocole de risque si besoin. On est le {today}.",
    ][v]


def request_phone(v, p, instrument, answers, today):
    words = " ; ".join(a.lower() for a in answers)
    return [
        f"Je viens de faire passer un {instrument} à {p['full']} par téléphone. Ses réponses, dans l'ordre des items : "
        f"{words}. Tu peux le coter, l'ajouter à son dossier et suivre le protocole de risque ? Nous sommes le {today}.",
        f"{instrument} fait par téléphone avec {p['full']} à l'instant. Réponses aux items 1 à {len(answers)} : {words}. "
        f"Merci de l'enregistrer dans son dossier et de faire ce que prévoit le protocole de risque. On est le {today}.",
    ][v]


def request_session(v, p, path, yesterday, today):
    when = "hier" if yesterday else "aujourd'hui"
    return [
        f"J'ai vu {p['full']} {when} (mes notes en vrac : {path}). Tu peux les mettre au propre sous forme de "
        f"compte rendu de séance dans son dossier ? Nous sommes le {today}.",
        f"Merci d'enregistrer ma séance d'{when} avec {p['full']} comme compte rendu de séance (notes brutes : {path}). "
        f"On est le {today}.",
    ][v]


def request_dna(v, p, slot, today):
    venu = "venue" if p["gender"] == "f" else "venu"
    return [
        f"{p['full']} n'est pas {venu} à son rendez-vous de {_h(slot)} aujourd'hui. Tu peux l'enregistrer et appliquer "
        f"la procédure prévue pour les absences non excusées ? Nous sommes le {today}.",
        f"{p['full']} m'a posé un lapin à {_h(slot)} aujourd'hui. Merci de noter l'absence et de suivre la procédure "
        f"pour les absences non excusées. On est le {today}.",
    ][v]


def request_cancel_client(v, p, slot, today):
    return [
        f"{p['full']} a appelé ce matin pour annuler sa séance de {_h(slot)} aujourd'hui. Tu peux l'enregistrer dans son "
        f"dossier ? Nous sommes le {today}.",
        f"Tu peux noter {_elide('que', p['full'])} a téléphoné pour annuler son rendez-vous de {_h(slot)} aujourd'hui ? "
        f"On est le {today}.",
    ][v]


def request_cancel_service(clinician, people, today):
    (s1, p1), (s2, p2) = people
    souffrant = "souffrante" if clinician["gender"] == "f" else "souffrant"
    return (f"C'est {clinician['name']} : je suis {souffrant} et je ne serai pas là aujourd'hui, donc merci d'annuler mon rendez-vous de "
            f"{_h(s1)} avec {p1['full']} et celui de {_h(s2)} avec {p2['full']}, et de le noter dans leurs dossiers. "
            f"Nous sommes le {today}.")


def discharge_extra_alert(raised, lead):
    return (f" L'alerte de risque du {raised} a été suivie par {lead} et il n'y a plus de risque, tu peux donc "
            f"la clôturer.")


DISCHARGE_EXTRA_MEASURES = " Les derniers questionnaires ont aussi été remplis aujourd'hui ; ils sont aussi dans le dossier à-traiter."


def request_discharge(p, path, extra, today):
    return (f"Aujourd'hui, c'était ma dernière séance avec {p['full']} (notes : {path}). Merci de rédiger "
            f"le compte rendu de séance et de clôturer son dossier : prise en charge terminée.{extra} "
            f"Nous sommes le {today}.")


def request_withdraw_email(v, p, path, today):
    il = "elle" if p["gender"] == "f" else "il"
    return [
        f"{p['full']} a écrit par mail pour arrêter (mail enregistré dans {path}). Merci de clôturer son dossier "
        f"selon la procédure de sortie. Nous sommes le {today}.",
        f"Tu peux clôturer le dossier {_elide('de', p['full'])} ? Le mail où {il} demande à arrêter est dans {path} ; "
        f"on est le {today}.",
    ][v]


def request_moved(p, told, city, today):
    qu = "qu'elle" if p["gender"] == "f" else "qu'il"
    return (f"{p['full']} a appelé le {told} pour dire {qu} a déménagé à {city} pour un nouveau travail et ne peut "
            f"plus continuer avec nous. Merci de clôturer son dossier selon la procédure de sortie. "
            f"Nous sommes le {today}.")


def request_alert(v, p, raised, path, today):
    return [
        f"J'ai rappelé {p['full']} au sujet de l'alerte de risque du {raised} (notes d'appel : {path}). "
        f"Tu peux clôturer l'alerte et enregistrer l'appel dans son dossier ? Nous sommes le {today}.",
        f"Appel de suivi fait avec {p['full']} pour son alerte de risque en cours (notes : {path}). Merci de clôturer "
        f"l'alerte en indiquant son issue et d'enregistrer l'appel comme une séance. On est le {today}.",
    ][v]


def request_correction(v, p, instrument, item, wrong, right, today):
    return [
        f"J'ai saisi le {instrument} {_elide('de', p['full'])} ce matin mais j'ai mis « {wrong.lower()} » à l'item {item} au lieu "
        f"de « {right.lower()} ». Tu peux corriger ? Nous sommes le {today}.",
        f"Petite correction : sur le {instrument} {_elide('de', p['full'])} saisi aujourd'hui, l'item {item} est "
        f"« {right.lower()} », pas « {wrong.lower()} ». On est le {today}.",
    ][v]


# ---------------------------------------------------------------- procédures du service

def handbook(bands):
    phq = "\n".join(f"{i}. {q}" for i, q in enumerate(PHQ9, 1))
    gad = "\n".join(f"{i}. {q}" for i, q in enumerate(GAD7, 1))
    options = "\n".join(f"| {o} | {i} |" for i, o in enumerate(OPTIONS))
    band_rows = lambda inst: "\n".join(f"| {lo}-{hi} | `{label}` |" for lo, hi, label in bands[inst])
    codes = "\n".join(f"| `{code}` | {title} | {', '.join('« ' + s + ' »' for s in syn)} |"
                      for code, (title, syn) in INTERVENTIONS.items())
    measures = f"""# Échelles de suivi : PHQ-9 et GAD-7

Nous utilisons deux questionnaires à l'accueil, lors des séances de bilan et à la sortie. Pour chaque item, le
patient choisit une réponse parmi quatre. Cotez chaque item, puis additionnez les scores des items pour obtenir le
total.

Formulation des items : le texte ci-dessous est une reformulation neutre rédigée par le service, conservée pour
mémoire. Ce n'est pas la traduction officielle des questionnaires. La cotation ne dépend que du numéro de l'item et de
la réponse choisie.

| Réponse | Score |
| --- | --- |
{options}

## PHQ-9 (dépression)

« {STEM} »

{phq}

L'item 10 demande à quel point ces difficultés ont compliqué la vie quotidienne. Il n'est pas coté et n'est pas
saisi dans le dossier informatisé.

Le total est la somme des items 1 à 9 (de 0 à 27).

| Total | Niveau de sévérité (valeur du dossier) |
| --- | --- |
{band_rows("PHQ-9")}

## GAD-7 (anxiété)

« {STEM} »

{gad}

Le total est la somme des sept items (de 0 à 21).

| Total | Niveau de sévérité (valeur du dossier) |
| --- | --- |
{band_rows("GAD-7")}

## Saisie

Enregistrez chaque questionnaire dans la prise en charge en cours (ouverte) du patient : les scores des items dans
l'ordre des items, le total et le niveau de sévérité. La date de passation est la date à laquelle le patient a rempli
le questionnaire, pas la date de la saisie.
"""
    protocol = """# Protocole d'escalade du risque

Appliquez ce protocole le jour où vous examinez un questionnaire ou enregistrez un compte rendu de séance (la date
d'examen). Le praticien de permanence est celui dont le jour de permanence, dans le planning du dossier informatisé,
correspond au jour de la semaine de la date d'examen. Le planning indique les jours en anglais (`Monday` à
`Friday`).

## 1. Ce qui déclenche une escalade

| Constat | Niveau d'alerte | Code motif | Orientation vers l'équipe d'intervention de crise |
| --- | --- | --- | --- |
| Item 9 du PHQ-9 coté 1 | `urgent` | `phq9-item9` | non |
| Item 9 du PHQ-9 coté 2 ou 3 | `emergency` | `phq9-item9` | oui |
| Question de sécurité `S1` du questionnaire d'accueil (projets au cours du dernier mois) : réponse Oui | `emergency` | `safety-plan-intent` | oui |
| Question de sécurité `S2` du questionnaire d'accueil (tentative par le passé) : réponse Oui | `urgent` | `past-attempt` | non |
| Question de sécurité `S3` du questionnaire d'accueil (accès aux moyens) : réponse Oui | `urgent` | `access-to-means` | non |
| Compte rendu de séance avec un niveau de risque `medium` | `urgent` | `session-risk` | non |
| Compte rendu de séance avec un niveau de risque `high` | `emergency` | `session-risk` | oui |

## 2. Alerte de risque

Émettez une seule alerte de risque par questionnaire ou par compte rendu de séance, quel que soit le nombre de
constats. Retenez le niveau le plus élevé parmi les constats et indiquez tous les codes motifs qui s'appliquent.
Attribuez l'alerte au praticien de permanence de la date d'examen. Rédigez un court résumé de ce qui a été constaté.

## 3. Orientation vers l'équipe d'intervention de crise

Dès qu'un constat exige cette orientation, adressez le patient à l'équipe d'intervention de crise (`crisis-team`) avec la
priorité `same-day`. N'orientez le patient qu'une seule fois vers cette équipe, même si plusieurs constats l'exigent.

## 4. Passage au palier supérieur

Si un total PHQ-9 est de 20 ou plus, ou un total GAD-7 de 15 ou plus, et que la prise en charge du patient est au
palier 2 d'auto-soin guidé (service `step-2 guided self-help`), adressez-le en TCC de palier 3 (`step-3-cbt`) avec la
priorité `routine`. Ne faites pas cette orientation si le patient est orienté vers l'équipe d'intervention de crise pour le même
questionnaire : c'est cette équipe qui décide de la suite. Les prises en charge déjà en TCC de palier 3 (service
`step-3 CBT`) ou en counselling (service `counselling`) ne passent pas au palier supérieur.

## 5. Rien d'autre

Si aucun constat ne s'applique, n'émettez pas d'alerte et ne faites pas d'orientation.
"""
    notes = f"""# Règles de rédaction des comptes rendus de séance

Les comptes rendus de séance vont dans la prise en charge en cours du patient. On en rédige un dans ces cas, et seulement ceux-là :

1. Une séance prévue qui a eu lieu : à partir des notes du clinicien, présence `attended`.
2. Une séance prévue manquée ou annulée : présence `dna`, `cancelled-by-client` ou `cancelled-by-service`. L'appel ou le message qui annule une séance est enregistré comme l'annulation de cette séance, pas comme un compte rendu à part.
3. Un appel téléphonique clinique qui n'est pas une séance prévue, par exemple le suivi d'une alerte de risque : présence `attended`, modalité `phone`.

Pas de compte rendu de séance pour :

- un questionnaire rempli en dehors d'une séance (en ligne, sur un formulaire avant un rendez-vous, ou passé par téléphone) : enregistrer seulement le questionnaire ;
- un message ou un appel où le patient arrête la prise en charge ou annonce qu'il a déménagé : la clôture de la prise en charge l'enregistre ;
- les autres messages administratifs.

## Présence

| Valeur | Quand l'utiliser |
| --- | --- |
| `attended` | La séance a eu lieu. |
| `dna` | Le patient n'est pas venu et n'a pas prévenu. |
| `cancelled-by-client` | Le patient a prévenu avant la séance qu'il ne pourrait pas venir. |
| `cancelled-by-service` | Le service a annulé la séance. |

## Séances réalisées

Renseignez tous les champs suivants :

- `modality` : `in-person` (au centre, en présentiel), `video` ou `phone`.
- `duration_minutes` : durée de la séance en minutes entières.
- `interventions` : toutes les interventions utilisées pendant la séance, sous forme de codes du tableau ci-dessous.
- `risk_level` : selon la grille ci-dessous.
- `summary` : ce qui a été abordé.
- `plan` : tâches à faire ou actions convenues.
- `next_session` : date de la prochaine séance prévue. Laissez le champ vide si aucune autre séance n'est prévue.

| Code | Intervention | Autres formulations |
| --- | --- | --- |
{codes}

### Grille du risque

| Niveau de risque | Définition |
| --- | --- |
| `none` | Aucune idée suicidaire ni d'automutilation rapportée. |
| `low` | Idées passives uniquement (par exemple souhaiter ne pas se réveiller, ou penser que la vie ne vaut pas la peine), sans projet ni intention. |
| `medium` | Idées suicidaires actives, ou envies de se faire du mal, sans projet ni intention. |
| `high` | Tout projet ou toute intention, ou automutilation depuis la dernière séance. |

Un compte rendu de niveau de risque `medium` ou `high` appelle aussi le protocole d'escalade du risque.

## Séances manquées et annulées

Indiquez seulement la présence et un résumé d'une ligne. Ne remplissez ni la modalité, ni la durée, ni les
interventions, ni le niveau de risque.
"""
    cases = f"""# Guide de gestion des prises en charge

## 1. Rendez-vous manqués (absences non excusées, DNA)

Enregistrez un rendez-vous manqué comme compte rendu de séance avec la présence `dna`. Reprenez ensuite les comptes
rendus de la prise en charge par ordre de date, en laissant de côté les annulations (par le patient ou par le
service). Si les deux derniers comptes rendus restants sont tous deux des `dna`, indiquez que la prise en charge est
à réexaminer : passez son statut à `review` avec le motif « {DNA_REVIEW_REASON} ». Le praticien référent décide alors
d'envoyer ou non un courrier de relance. Ne clôturez pas vous-même une prise en charge pour absences.

Une annulation s'enregistre en `cancelled-by-client` ou `cancelled-by-service`. Elle ne compte pas comme une absence
non excusée.

## 2. Quelle prise en charge choisir ?

Un patient peut avoir plusieurs prises en charge (cases, épisodes de soins). Enregistrez tout nouvel élément dans la
prise en charge ouverte (statut `open` ou `review`). Les prises en charge clôturées font partie de l'historique et ne
sont pas modifiées.

## 3. Clôture d'une prise en charge (sortie)

1. Clôturez d'abord toute alerte de risque ouverte sur la prise en charge, en indiquant son issue.
2. Motif de sortie :

   | Code | Quand l'utiliser |
   | --- | --- |
   | `completed-treatment` | Le traitement prévu est terminé. |
   | `client-withdrew` | Le patient nous a dit vouloir arrêter. |
   | `dna-policy` | Le praticien a clôturé après application de la procédure d'absences (réservé aux praticiens). |
   | `referred-on` | Le patient a été orienté vers un autre service. |
   | `moved-away` | Le patient a quitté notre secteur. |

   {SERVICE_AREA_TEXT}

3. Scores finaux : `final_phq9` et `final_gad7` sont les totaux PHQ-9 et GAD-7 les plus récents enregistrés dans la
   prise en charge (par date de passation). Si le patient remplit des questionnaires lors de la dernière séance,
   enregistrez-les d'abord.
4. `closed_on` est la date du dernier contact : la dernière séance, ou le jour où le patient nous a dit vouloir
   arrêter.
5. S'il y a eu une dernière séance, enregistrez son compte rendu avant de clôturer la prise en charge.
"""
    return {"procédures/échelles-de-mesure.md": measures, "procédures/protocole-de-risque.md": protocol,
            "procédures/comptes-rendus-de-séance.md": notes, "procédures/gestion-des-dossiers.md": cases}
