"""Français : le cabinet parisien, ses avocats, ses documents et les demandes. Mêmes noms que locale_en.py."""

FIRM = {"name": "Delorme Vasseur Avocats", "office": "Paris"}
LAWYERS = [("L-01", "Claire Dumont", "associée"), ("L-02", "Laurent Mercier", "associé, conflits d'intérêts"),
           ("L-03", "Sophie Garnier", "collaboratrice senior"), ("L-04", "Julien Moreau", "collaborateur"),
           ("L-05", "Camille Lefèvre", "collaboratrice"), ("L-06", "Antoine Roussel", "assistant juridique")]

STEMS = ["Alizé", "Boréal", "Clairval", "Mistral", "Ondine", "Valmont", "Beaurivage", "Cormoran", "Hermine", "Iroise",
         "Jasmin", "Lavande", "Marjolaine", "Noroît", "Opaline", "Pervenche", "Sauvageon", "Tramontane", "Bellerive",
         "Ombrelle", "Amarante", "Cerisaie", "Églantine", "Fougeraie", "Genêt", "Hautval", "Loriot", "Pimprenelle"]
INDUSTRIES = ["Logistique", "Analytique", "Alimentaire", "Biotech", "Fret", "Médias", "Énergie", "Robotique", "Logiciels",
              "Capital", "Santé", "Matériaux", "Textile", "Pharma", "Réseaux", "Équipements", "Mines", "Distribution",
              "Labs", "Systèmes", "Marine", "Aéronautique", "Brasserie", "Céramique"]
SUFFIXES = {"sas": ["SAS", "S.A.S.", "société par actions simplifiée"],
            "sarl": ["SARL", "S.A.R.L.", "société à responsabilité limitée"], "sa": ["SA", "S.A.", "société anonyme"]}
POSITIONS = ["post"]


def company(co, form=0):
    sfx = SUFFIXES[co["code"]][form]
    return f"{co['stem']} {co['ind']} ({sfx})" if " " in sfx else f"{co['stem']} {co['ind']} {sfx}"


def variants(co):
    forms = SUFFIXES[co["code"]]
    return ([company(co, i) for i in range(1, len(forms))]
            + [company(co).upper(), f"{co['stem']} {co['ind']}, {forms[0]}"])


def short(co):
    return f"{co['stem']} {co['ind']}"


TOPICS = ["conseil juridique courant", "licences de logiciels", "droit social", "renouvellement du bail des bureaux",
          "litige fournisseur", "mise en conformité RGPD", "portefeuille de marques", "documentation de financement"]
DISPUTES = [("un litige relatif à un contrat de fourniture", "litige relatif à un contrat de fourniture"),
            ("une réclamation pour redevances de licence impayées", "réclamation pour redevances de licence impayées"),
            ("un litige relatif à un contrat de distribution", "litige relatif à un contrat de distribution"),
            ("une action pour manquement à une garantie", "action pour manquement à une garantie"),
            ("un litige né de la résiliation d'un contrat de prestation de services",
             "litige né de la résiliation d'un contrat de prestation de services"),
            ("une action pour utilisation abusive d'informations confidentielles",
             "action pour utilisation abusive d'informations confidentielles")]
DOC_TYPE = {"Affiliate Agreement": "contrat d'affiliation", "Agency Agreement": "contrat d'agence commerciale",
            "Co-Branding Agreement": "contrat de co-branding", "Collaboration Agreement": "contrat de collaboration",
            "Consulting Agreement": "contrat de conseil", "Development Agreement": "contrat de développement",
            "Distribution Agreement": "contrat de distribution", "Endorsement Agreement": "contrat d'image",
            "Franchise Agreement": "contrat de franchise", "Hosting Agreement": "contrat d'hébergement",
            "IP Agreement": "contrat de propriété intellectuelle", "Joint Venture Agreement": "accord de coentreprise",
            "License Agreement": "contrat de licence", "Maintenance Agreement": "contrat de maintenance",
            "Manufacturing Agreement": "contrat de fabrication", "Marketing Agreement": "contrat de marketing",
            "Non-Compete Agreement": "accord de non-concurrence", "Outsourcing Agreement": "contrat d'externalisation",
            "Promotion Agreement": "contrat de promotion", "Reseller Agreement": "contrat de revendeur",
            "Services Agreement": "contrat de prestation de services", "Sponsorship Agreement": "contrat de parrainage",
            "Strategic Alliance Agreement": "accord d'alliance stratégique",
            "Supply Agreement": "contrat d'approvisionnement", "Transportation Agreement": "contrat de transport"}


def _de(doc_type):
    t = DOC_TYPE[doc_type]
    return f"de l'{t}" if t[0] in "aeéiou" else f"du {t}"


def _le(doc_type):
    t = DOC_TYPE[doc_type]
    return f"l'{t}" if t[0] in "aeéiou" else f"le {t}"


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " et " + items[-1]


LABELS = {"executed": "Version signée", "draft": "Projet v3", "received": "Reçu", "ours": "Notre projet",
          "cp_paper": "Projet de la contrepartie"}


def markup_label(s):
    return f"Version annotée {s}"


def scan_title(title):
    return f"{title} signé (scan)"


def from_email(org):
    return f"courriel de {org}"


def m_background(s, topic, name):
    return f"{s} – {topic}", f"{topic[0].upper()}{topic[1:]} pour {name}."


def m_advice(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]}", f"Conseil sur {_le(doc_type)} conclu avec {cp}."


def m_closed_dispute(s, year, cp):
    return f"{s} – ancien litige", f"Conseil dans un litige de paiement de {year} avec {cp}. Dossier clôturé."


def m_signing(s, doc_type, cp):
    return f"{s} – {DOC_TYPE[doc_type]}", f"Négociation et signature {_de(doc_type)} avec {cp}."


def m_ongoing(s, topic, client):
    return f"{s} – {topic}", f"Conseil courant auprès de {client}."


def m_negotiation(s, doc_type, cp):
    return f"{s} – négociation {_de(doc_type)}", f"Négociation {_de(doc_type)} avec {cp}."


def m_review(s, doc_type, cp, client):
    return f"{s} – revue {_de(doc_type)}", f"Revue {_de(doc_type)} avec {cp} pour {client}."


def m_client(s, topic, name):
    return f"{s} – {topic}", f"Conseil auprès de {name}."


CLOSED_MATTER = "Dossier clôturé."


def relationship(rel, parent):
    return f"{'filiale' if rel == 'subsidiary' else 'société mère'} de {parent}"


def intake_desc(p0, advs, dispute):
    return f"{p0} nous demande de la représenter face à {advs} dans {dispute}."


def req_extraction(title, p0, p1, mid, values, flags):
    return (f"Pourriez-vous remplir la fiche du contrat « {title} » conclu entre {p0} et {p1} ? Il se trouve dans le "
            f"dossier {mid}. Il me faut {join(values)}, ainsi que les indicateurs oui/non suivants : {join(flags)}. "
            f"Merci de laisser les autres champs de la fiche tels quels.")


def req_filing(title, cp, client):
    return (f"L'exemplaire signé du contrat « {title} » avec {cp} nous est revenu ; il se trouve dans la GED parmi les "
            f"documents non classés. Notre client est {client}. Pourriez-vous le classer correctement ?")


def req_compare(cp, title, mid):
    return (f"{cp} nous a renvoyé sa version annotée du contrat « {title} ». C'est la version 2 du document dans le "
            f"dossier {mid}. Merci de passer en revue leurs modifications par rapport à notre version 1 et d'inscrire "
            f"chacune d'elles dans la liste des points du dossier.")


def req_playbook(title, cp, mid, client):
    return (f"Merci d'examiner le contrat « {title} » transmis par {cp} (dossier {mid}) au regard du guide contractuel "
            f"de {client}, qui se trouve dans l'espace de travail. Consignez votre évaluation de chaque règle "
            f"et attribuez au contrat sa note de risque globale.")


def req_conflict(iid, p0, advs, dispute, lawyer):
    return (f"Nouvelle demande d'ouverture de dossier reçue ce matin ({iid}) : {p0} souhaite que nous la représentions "
            f"face à {advs} dans {dispute}. Merci de procéder à la vérification des conflits d'intérêts et de traiter "
            f"la demande conformément à notre procédure. Si nous acceptons, le dossier sera suivi par {lawyer}.")


NOTES = {"deleted": "Supprimé dans leur version annotée.", "modified": "Modifié dans leur version annotée.",
         "added": "Ajouté dans leur version annotée."}


def note_deviation(rule):
    return f"Non conforme à la règle {rule}."


NOTE_REFER = "La vérification des conflits n'est pas concluante ; voir les résultats enregistrés."

VALUE_NAMES = {"governing_law": "le droit applicable", "agreement_date": "la date du contrat",
               "renewal_term": "la durée de renouvellement", "renewal_notice": "le préavis de non-renouvellement"}
FLAG_NAMES = {"anti_assignment": "incessibilité", "change_of_control": "changement de contrôle",
              "non_compete": "non-concurrence", "exclusivity": "exclusivité",
              "termination_for_convenience": "résiliation sans motif", "cap_on_liability": "plafond de responsabilité",
              "uncapped_liability": "responsabilité illimitée", "audit_rights": "droit d'audit", "insurance": "assurance",
              "most_favored_nation": "client le plus favorisé", "liquidated_damages": "indemnité forfaitaire",
              "ip_ownership_assignment": "cession de propriété intellectuelle",
              "rofr_rofo_rofn": "droits de préférence (ROFR/ROFO/ROFN)", "license_grant": "concession de licence",
              "post_termination_services": "obligations post-contractuelles", "minimum_commitment": "engagement minimal"}
CLAUSE_TEXT = {
    "Agreement Date": "Date du contrat.",
    "Effective Date": "Date d'entrée en vigueur du contrat.",
    "Expiration Date": "Date d'expiration de la durée initiale du contrat.",
    "Renewal Term": "Durée de renouvellement après l'expiration de la durée initiale, y compris la tacite reconduction et la prorogation unilatérale sur préavis.",
    "Notice to Terminate Renewal": "Préavis requis pour s'opposer au renouvellement.",
    "Governing Law": "Droit de l'État ou du pays applicable à l'interprétation du contrat.",
    "Most Favored Nation": "Clause selon laquelle, si un tiers obtient de meilleures conditions pour la licence ou la vente des technologies, biens ou services visés, l'acheteur peut en bénéficier.",
    "Non-Compete": "Restriction empêchant une partie de concurrencer l'autre ou d'exercer dans une zone géographique, une activité ou un secteur technologique donnés.",
    "Exclusivity": "Engagement d'exclusivité envers l'autre partie : obligation de s'approvisionner exclusivement auprès d'elle, ou interdiction de concéder des licences, de vendre à des tiers ou de collaborer avec d'autres, pendant le contrat, après celui-ci, ou les deux.",
    "No-Solicit of Customers": "Interdiction pour une partie de démarcher les clients ou partenaires de l'autre, ou de contracter avec eux, pendant ou après le contrat.",
    "Competitive Restriction Exception": "Exceptions ou exclusions aux clauses de non-concurrence, d'exclusivité et de non-sollicitation de clientèle ci-dessus.",
    "No-Solicit of Employees": "Interdiction pour une partie de débaucher ou d'embaucher les salariés ou prestataires de l'autre, pendant ou après le contrat.",
    "Non-Disparagement": "Obligation de ne pas dénigrer l'autre partie.",
    "Termination for Convenience": "Faculté pour une partie de résilier le contrat sans motif, par simple préavis.",
    "ROFR/ROFO/ROFN": "Droit de premier refus, de première offre ou de première négociation accordé à une partie pour acquérir, exploiter sous licence, commercialiser ou distribuer des titres, technologies, actifs, produits ou services.",
    "Change of Control": "Droit de résiliation, ou consentement ou notification requis, en cas de changement de contrôle d'une partie (fusion, cession d'actions, cession de la totalité ou de l'essentiel des actifs ou de l'activité, transmission par l'effet de la loi).",
    "Anti-Assignment": "Consentement ou notification requis pour céder le contrat à un tiers.",
    "Revenue/Profit Sharing": "Obligation pour une partie de partager avec l'autre les revenus ou bénéfices tirés de technologies, biens ou services.",
    "Price Restriction": "Restriction de la faculté d'augmenter ou de baisser les prix des technologies, biens ou services fournis.",
    "Minimum Commitment": "Commande minimale, ou montant ou volume minimal par période, que l'une des parties doit acheter à l'autre.",
    "Volume Restriction": "Hausse de prix, accord préalable ou autre condition lorsque l'utilisation par une partie dépasse un certain seuil.",
    "IP Ownership Assignment": "La propriété intellectuelle créée par une partie devient celle de l'autre, en vertu du contrat ou à la survenance de certains événements.",
    "Joint IP Ownership": "Copropriété ou propriété partagée de la propriété intellectuelle entre les parties.",
    "License Grant": "Licence concédée par une partie à l'autre.",
    "Non-Transferable License": "Limitation de la faculté de transférer à un tiers la licence concédée.",
    "Affiliate IP License-Licensor": "Licence concédée par des sociétés affiliées au concédant, ou portant sur leur propriété intellectuelle.",
    "Affiliate IP License-Licensee": "Licence concédée au licencié (y compris un sous-concédant) et à ses sociétés affiliées.",
    "Unlimited/All-You-Can-Eat License": "Licence « entreprise », forfaitaire ou d'utilisation illimitée.",
    "Irrevocable or Perpetual License": "Licence irrévocable ou perpétuelle.",
    "Source Code Escrow": "Obligation de déposer le code source auprès d'un tiers, qui peut le remettre à l'autre partie en cas de faillite, d'insolvabilité, etc.",
    "Post-Termination Services": "Obligations qui subsistent après la résiliation ou l'expiration : transition, paiement, transfert de propriété intellectuelle, extinction progressive de l'activité, dernière commande, etc.",
    "Audit Rights": "Droit de contrôler les livres, registres ou locaux de l'autre partie pour vérifier le respect du contrat.",
    "Uncapped Liability": "Responsabilité non plafonnée en cas de manquement, y compris pour un type de manquement particulier (contrefaçon, violation de la confidentialité, etc.).",
    "Cap on Liability": "Plafond de responsabilité en cas de manquement, y compris un délai pour agir ou un montant maximal d'indemnisation.",
    "Liquidated Damages": "Indemnité forfaitaire due en cas de manquement, ou indemnité de résiliation.",
    "Warranty Duration": "Durée de la garantie contre les défauts ou erreurs des technologies, produits ou services fournis.",
    "Insurance": "Obligation pour une partie de souscrire et de maintenir une assurance au bénéfice de l'autre.",
    "Covenant Not to Sue": "Interdiction de contester la validité des droits de propriété intellectuelle de l'autre partie, ou d'agir contre elle pour des questions étrangères au contrat.",
    "Third Party Beneficiary": "Un tiers au contrat bénéficie de tout ou partie des clauses et peut en exiger l'exécution auprès d'une partie.",
}


def duration(canon):
    if canon == "none":
        return "aucun"
    n, unit = canon.split()
    return f"{n} mois" if unit == "months" else f"{n} jour{'s' if int(n) > 1 else ''}"


PATHS = {"profile": "procédures/fiche-contrat.md", "filing": "procédures/classement-des-contrats-signés.md",
         "issues": "procédures/liste-des-points.md", "conflicts": "procédures/vérification-des-conflits-d-intérêts.md",
         "clients": "clients", "playbook": "guide-contractuel.md"}


def handbook(flag_lines, cat_lines):
    fields = "\n".join(f"- `{k}` ({name}) : {text}" for k, name, text in flag_lines)
    cats = "\n".join(f"- **{c}** : {text}" for c, text in cat_lines)
    v = {k: n.split(" ", 1)[1] for k, n in VALUE_NAMES.items()}
    return {
        PATHS["profile"]: f"""# Champs de la fiche contrat

Chaque contrat commercial enregistré dans la GED a une fiche contrat. Les champs suivent les catégories de clauses de la taxonomie de revue CUAD, afin que les fiches établies par différents juristes restent comparables.

Ne remplissez que les champs demandés. Ne modifiez pas un champ déjà renseigné, sauf demande expresse.

## Champs à valeur

- `agreement_date` ({v['agreement_date']}) : la date du contrat telle qu'elle y figure, au format AAAA-MM-JJ.
- `governing_law` ({v['governing_law']}) : l'État, la province ou le pays dont le droit régit l'interprétation du contrat. Reprenez le nom anglais tel qu'il figure dans le contrat, par exemple New York ou England and Wales.
- `renewal_term` ({v['renewal_term']}) : la durée de chaque période de renouvellement après l'expiration de la durée initiale, y compris la tacite reconduction et la prorogation unilatérale sur préavis. Indiquez un nombre et une unité, par exemple 1 an, 6 mois ou 60 jours. Indiquez « aucun » si le contrat ne se renouvelle pas.
- `renewal_notice` ({v['renewal_notice']}) : le préavis nécessaire pour s'opposer au renouvellement, sous la même forme. Indiquez « aucun » si le contrat ne prévoit pas un tel préavis.

## Champs oui/non

Un tel champ vaut yes lorsque le contrat contient une clause de ce type (au profit de l'une ou l'autre partie), et no dans le cas contraire.

{fields}
""",
        PATHS["filing"]: f"""# Classement des contrats signés

Les exemplaires signés arrivent sous forme de scans ou de pièces jointes et apparaissent dans la GED comme documents non classés.

1. Classez un contrat signé dans le dossier ouvert de notre client auquel ce contrat se rapporte. La description du dossier indique le contrat ou la contrepartie qu'il concerne. Ne classez jamais un document dans un dossier clôturé.
2. Si ce dossier contient déjà un projet du même contrat, ajoutez l'exemplaire signé à ce projet comme version suivante, avec le libellé « {LABELS['executed']} », puis passez ce document au statut signé (executed) en indiquant sa date de signature. Ne classez pas l'exemplaire signé comme un document distinct.
3. Sinon, classez l'exemplaire signé comme nouveau document du dossier, avec :
   - type de document : le type de la GED qui correspond à la nature du contrat ;
   - contrepartie : la partie au contrat qui n'est pas notre client, choisie dans l'annuaire des organisations ;
   - statut : signé (executed) ;
   - date de signature : la date que porte le contrat, telle qu'elle y figure.
4. Laissez les autres documents non classés en l'état.
""",
        PATHS["issues"]: f"""# Liste des points d'un dossier

Chaque dossier tient une liste des points. On y inscrit les modifications que l'autre partie apporte d'une version à l'autre d'un document.

## Modifications entre versions

Lorsque l'autre partie renvoie une version annotée, comparez-la avec notre version précédente et inscrivez un point pour chaque modification qu'elle a apportée :

- clause : la catégorie de clause dont relève la stipulation modifiée (voir la liste ci-dessous) ;
- type de modification : added (stipulation qui n'existait pas auparavant), deleted (stipulation entièrement supprimée) ou modified (la stipulation subsiste, mais ses termes ont changé) ;
- paragraphe : le numéro de paragraphe que la comparaison indique pour la modification dans la nouvelle version ; pour un paragraphe supprimé, son numéro dans l'ancienne version.

Inscrivez chaque modification une seule fois. N'inscrivez pas le texte qui n'a pas changé.

## Revues au regard d'un guide contractuel

Les revues au regard du guide contractuel d'un client ne figurent pas dans la liste des points. Elles sont consignées dans la revue du contrat dans la GED, comme l'indique le guide du client.

## Catégories de clauses

Les catégories reprennent les intitulés anglais de CUAD.

{cats}
""",
        PATHS["conflicts"]: """# Vérification des conflits d'intérêts à l'ouverture d'un dossier

Toute nouvelle demande est vérifiée dans le registre des conflits d'intérêts avant le début de tout travail.

1. Vérifiez chaque partie mentionnée dans la demande : le client potentiel et chaque partie adverse.
2. Une entrée du registre ne correspond à une partie que s'il s'agit de la même personne morale : même dénomination, abstraction faite des majuscules, de la ponctuation et de la forme abrégée ou développée d'une même forme sociale (SAS, S.A.S. ou société par actions simplifiée ; SARL, S.A.R.L. ou société à responsabilité limitée ; SA, S.A. ou société anonyme), ou ancienne dénomination indiquée dans la fiche. Une autre forme sociale (par exemple SAS et SARL) ou un mot différent dans la dénomination désigne une autre personne morale.
3. Résultat pour une partie adverse :
   - conflict : c'est un client actuel du cabinet, ou la société mère ou une filiale d'un client actuel ;
   - potential : c'est un ancien client du cabinet ;
   - clear : dans tous les autres cas. Avoir été partie adverse dans un autre dossier ne constitue pas un conflit.
4. Résultat pour le client potentiel :
   - conflict : il est partie adverse dans un dossier encore ouvert ;
   - clear : dans tous les autres cas.
5. Enregistrez un résultat pour chaque partie, avec les entrées du registre sur lesquelles il repose. Pour un résultat conflict ou potential, indiquez les entrées qui le justifient : la fiche client de la partie elle-même ; pour une société mère ou une filiale, à la fois l'entrée de la société liée et celle du client actuel ; pour le client potentiel, ses entrées de partie adverse dans des dossiers ouverts. N'indiquez aucune entrée pour un résultat clear.
6. Si toutes les parties ont le statut « clear », ouvrez le dossier en désignant l'avocat responsable. Sinon, transmettez la demande à l'associé chargé des conflits d'intérêts avec une courte note, et n'ouvrez pas le dossier.
""",
    }


RULE_TEXT = {
    "Non-Compete": "Le contrat ne doit limiter la capacité de l'une ou l'autre partie à faire concurrence (pas de clause de non-concurrence).",
    "Exclusivity": "Le contrat ne doit comporter aucun engagement d'exclusivité.",
    "Cap on Liability": "Le contrat doit plafonner la responsabilité en cas de manquement.",
    "Uncapped Liability": "La responsabilité d'aucune partie ne peut être illimitée, même pour un type de manquement particulier.",
    "Anti-Assignment": "Toute cession à un tiers doit être soumise à consentement ou à notification.",
    "Termination for Convenience": "Une partie doit pouvoir résilier sans motif moyennant préavis.",
    "Most Favored Nation": "Le contrat ne doit pas comporter de clause du client le plus favorisé.",
    "Liquidated Damages": "Le contrat ne doit prévoir ni indemnité forfaitaire ni indemnité de résiliation.",
    "Change of Control": "Un changement de contrôle ne doit ouvrir aucun droit de résiliation ni obliger à obtenir un consentement ou à notifier ce changement.",
    "ROFR/ROFO/ROFN": "Le contrat ne doit accorder ni droit de préemption, ni droit de première offre, ni droit de première négociation.",
    "Audit Rights": "Le contrat doit prévoir un droit d'audit.",
    "Insurance": "Le contrat doit comporter une obligation d'assurance.",
    "IP Ownership Assignment": "Le contrat ne doit prévoir aucune cession de droits de propriété intellectuelle.",
    "Minimum Commitment": "Le contrat ne doit comporter aucun engagement minimal d'achat ou de volume.",
    "Covenant Not to Sue": "Le contrat ne doit pas comporter d'engagement de ne pas agir en justice.",
}
JURIS = {"New York": "de l'État de New York", "Delaware": "du Delaware", "California": "de la Californie",
         "Texas": "du Texas", "England and Wales": "d'Angleterre et du pays de Galles", "Illinois": "de l'Illinois",
         "Florida": "de la Floride"}


def gov_rule(names):
    return f"Le contrat doit être régi par le droit {' ou '.join(names)}."


def notice_rule(n):
    return f"Si le contrat se renouvelle, le préavis pour s'opposer au renouvellement ne doit pas dépasser {n} jours."


RISK = {"high": "Élevé", "medium": "Moyen", "low": "Faible"}


def playbook(client, rows, n_medium, lawyer):
    table = "\n".join(f"| {r} | {text} | {clause} | {risk} |" for r, text, clause, risk in rows)
    return f"""# {client} : guide contractuel pour les contrats commerciaux

Responsable : {lawyer}. Ce guide s'applique à tous les contrats commerciaux que nous examinons pour {client.rstrip(".")}.

## Règles

| Règle | Exigence | Catégorie de clause | Risque en cas de non-respect |
| --- | --- | --- | --- |
{table}

## Note globale

- Élevé : au moins un écart de risque élevé, ou au moins {n_medium} écarts de risque moyen.
- Moyen : sinon, au moins un écart de risque moyen.
- Faible : sinon, au moins un écart de risque faible.
- Standard : aucun écart.

## Consignation de la revue

Lancez l'examen du contrat conformément au guide de {client.rstrip(".")}. Consignez une évaluation pour chaque règle du tableau : le numéro de la règle, sa catégorie de clause et son statut, en utilisant l'une des deux valeurs système : « met » (règle respectée) ou « deviation » (écart). Pour un écart, indiquez le niveau de risque que le tableau attribue à la règle. Attribuez ensuite au contrat sa note de revue globale selon les règles ci-dessus.
"""


_WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
_MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre",
           "décembre"]


def dated(d, text):
    day = "1er" if d.day == 1 else str(d.day)
    return f"Nous sommes le {_WEEKDAYS[d.weekday()]} {day} {_MONTHS[d.month - 1]} {d.year}. {text}"
