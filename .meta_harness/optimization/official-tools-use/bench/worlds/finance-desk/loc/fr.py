"""Français, société assujettie en France (euro, CGI)."""

MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre",
          "décembre"]


def long_date(d):
    return f"{'1er' if d.day == 1 else d.day} {MONTHS[d.month - 1]} {d.year}"


def month_name(m):
    return f"{MONTHS[int(m[5:7]) - 1]} {m[:4]}"


THOUSANDS = " "


def money(minor, dec):
    sign = "-" if minor < 0 else ""
    units, cents = divmod(abs(minor), 10 ** dec)
    whole = f"{units:,}".replace(",", " ")
    return f"{sign}{whole},{cents:0{dec}d} €" if dec else f"{sign}{whole} €"


def rate_text(kind, rate):
    pct = f"{float(rate) * 100:g}".replace(".", ",") + " %"
    return {"rated": pct, "zero": "exonéré (0 %)", "exempt": "exonéré", "none": "hors champ",
            "reverse": f"{pct} (autoliquidation)", "blocked": "non déductible"}[kind]


def tax_label(kind, rate):
    pct = f"{float(rate) * 100:g}".replace(".", ",") + " %"
    return {"rated": f"TVA {pct}", "zero": "Exonéré avec droit à déduction", "exempt": "Exonéré",
            "none": "Hors champ de la TVA", "reverse": f"Autoliquidation {pct}", "blocked": "TVA non déductible"}[kind]


COMPANIES = ["Arvel Instruments SAS", "Laboratoires Beaulieu SARL", "Delorme Métrologie SA"]
DIRECTORS = ["Jean-Marc Perrin", "Sophie Morel"]
FIN_DIRECTORS = ["Claire Dubois", "Thomas Lefort"]
CFOS = ["Isabelle Roux", "Nicolas Bertin"]
AUDIT_LEADS = ["Camille Girard", "Julien Fabre"]
BANK = "Banque Méridienne"
BANK_ACCOUNT = "Compte courant {bank}"
CITIES = ["Lyon", "Grenoble", "Nantes", "Lille", "Rennes"]
ADDRESS = "{city}, {country}"
COUNTRIES = {"GB": "Royaume-Uni", "FR": "France", "CN": "Chine", "RU": "Russie", "AE": "Émirats arabes unis",
             "JP": "Japon", "KR": "Corée du Sud", "DE": "Allemagne", "US": "États-Unis", "IE": "Irlande",
             "SG": "Singapour", "NL": "Pays-Bas"}

ACCOUNTS = {
    "1000": "Banque — compte courant", "1100": "Clients", "1150": "Produits à recevoir", "1200": "Charges constatées d'avance",
    "1500": "Matériel", "1510": "Matériel de transport", "2100": "Fournisseurs", "2200": "TVA collectée",
    "2210": "TVA déductible", "2220": "TVA à décaisser", "2300": "Charges à payer", "2400": "Produits constatés d'avance",
    "3000": "Capital social", "3100": "Report à nouveau", "4000": "Ventes de marchandises",
    "4100": "Prestations de services", "4200": "Autres produits d'exploitation", "6100": "Loyers",
    "6110": "Énergie", "6200": "Déplacements", "6210": "Réceptions et repas d'affaires", "6220": "Réunions",
    "6300": "Fournitures de bureau", "6310": "Petit matériel", "6400": "Logiciels", "6410": "Hébergement cloud",
    "6500": "Publicité", "6600": "Honoraires", "6700": "Assurances", "6800": "Télécommunications",
    "6900": "Services bancaires", "7000": "Charges d'intérêts", "7100": "Produits d'intérêts",
}
DEPTS = {"ADM": "Administration", "SAL": "Commercial", "ENG": "Ingénierie", "OPS": "Exploitation"}

VENDORS = {
    "hosting": [("Nuagelis SAS", "Nuagelis"), ("Hébergia Cloud SARL", "Hébergia")],
    "software": [("Logicompta SAS", "Logicompta"), ("Ateliers Numériques SARL", "Ateliers Numériques")],
    "office": [("Papeterie Moreau", "Papeterie Moreau"), ("Bureau Plus Distribution", "Bureau Plus")],
    "telecom": [("Télécom Azur SA", "Télécom Azur"), ("Fibrea Réseaux", "Fibrea")],
    "utilities": [("Énergies du Rhône SA", "Énergies du Rhône"), ("Volta Énergie SAS", "Volta Énergie")],
    "rent": [("SCI Les Terrasses", "SCI Les Terrasses"), ("Foncière Bellecour", "Foncière Bellecour")],
    "meals": [("Brasserie Le Comptoir", "Le Comptoir"), ("Restaurant La Table d'Hugo", "Table d'Hugo")],
    "marketing": [("Agence Lumière Pub", "Lumière Pub"), ("Médiaclic SARL", "Médiaclic")],
    "professional": [("Cabinet Durand Avocats", "Durand Avocats"), ("Fiduciaire Martel", "Fiduciaire Martel")],
    "insurance": [("Mutuelles du Centre Assurances", "Mutuelles du Centre"), ("Garantia Assurances SA", "Garantia")],
    "equipment": [("Électronique Vidal", "Vidal"), ("Composants Ferrand SAS", "Ferrand")],
    "hotel": [("Hôtel du Parc", "Hôtel du Parc"), ("Hôtel des Voyageurs", "Hôtel des Voyageurs")],
}
CONFLICT = ("Nova Bureau Cloud SAS", "Nova Bureau", "Bureau Cloud")
UNKNOWN = ["Négoce Martin", "Transports Bonnet", "Lemoine Frères", "Comptoir des Alpes"]
UPPER_FEED = True
FEED = {"card": "PAIEMENT CB {name}", "dd": "PRLV SEPA {name}", "out": "VIR SEPA EMIS {name}",
        "in": "VIR SEPA RECU {name} REF {ref}", "atm": "RETRAIT DAB {place}", "fee": "FRAIS TENUE DE COMPTE",
        "interest": "INTERETS CREDITEURS", "refund": "REMBOURSEMENT {name}", "payout": "VIR {processor} {ref}"}
ATM_WORD = "retrait dab"
FEE_WORD = "frais tenue de compte"
INTEREST_WORD = "interets crediteurs"
REVIEW_NOTE = {"owner": "Opération personnelle du dirigeant ; merci d'indiquer le traitement.",
               "over-limit": "Montant au-dessus du seuil de contrôle.", "conflict": "Deux règles fournisseurs s'appliquent.",
               "no-rule": "Aucune règle ne couvre ce tiers.", "overpayment": "Encaissement supérieur au solde dû.",
               "ambiguous": "Plusieurs factures ouvertes ont ce montant.",
               "mismatch": "Le paiement ne correspond pas au solde de la facture fournisseur.",
               "no-match": "Aucune pièce ouverte ne correspond."}

FILES = {"chart": "plan-comptable.md", "feed_rules": "regles-releve-bancaire.md", "matching": "regles-de-lettrage.md",
         "payouts": "payvia-reversements-mars-2027.md", "tax_guide": "guide-tva.md", "bills_dir": "factures-fournisseurs-mars-2027",
         "budget_policy": "politique-budgetaire.md", "planning_notes": "notes-reprevision-T1-2027.md",
         "mus_plan": "plan-de-sondage-creances-clients.md", "conf_plan": "circularisation-tests-et-evaluation.md",
         "conf_dir": "reponses-circularisation", "cutoff": "procedure-cut-off-chiffre-affaires.md",
         "shipping_dir": "documents-expedition"}

CHART = {"title": "Plan comptable — {company}", "cols": ["Compte", "Intitulé", "Section analytique"], "req": "obligatoire",
         "h_depts": "Sections analytiques", "dcols": ["Code", "Service"]}

FEED_RULES = {
    "title": "Règles du relevé bancaire — {company}",
    "intro": "Ces règles s'appliquent au relevé de notre compte courant à la {bank} (compte 1000).",
    "h_checks": "Contrôles",
    "lead": "Appliquer à chaque ligne les contrôles ci-dessous, dans cet ordre. Le premier contrôle qui s'applique décide du "
            "traitement de la ligne. La comparaison de texte ne tient pas compte des majuscules.",
    "r1": "**Opérations du dirigeant.** Les retraits d'espèces (la ligne contient « {atm} ») et tout paiement versé à "
          "{director} ou reçu de {director} à titre personnel partent en contrôle avec le motif `owner`.",
    "r2": "**Paiements importants.** Un paiement sortant de {limit} ou plus part en contrôle avec le motif `over-limit`, sauf si "
          "la table des fournisseurs indique ce tiers comme récurrent.",
    "r3": "**Règles en conflit.** Si la ligne contient le texte de rapprochement de deux lignes ou plus de la table des "
          "fournisseurs et que ces lignes donnent des comptes différents, la ligne part en contrôle avec le motif `conflict`.",
    "r4": "**Table des fournisseurs.** Si la ligne contient le texte de rapprochement d'une ligne de la table, utiliser le "
          "compte, la section et le code TVA de cette ligne.",
    "r5": "**Opérations de la banque.** Les frais de notre banque (la ligne contient « {fee} ») vont au 6900 Services "
          "bancaires, section ADM, code TVA {fee_code}. Les intérêts versés par notre banque (la ligne contient « {interest} ») "
          "vont au 7100 Produits d'intérêts, sans section, code TVA {int_code}.",
    "r6": "**Tout le reste** part en contrôle avec le motif `no-rule`.",
    "h_equipment": "Matériel",
    "equipment": "Les lignes dont le compte est « 1500/6310 » sont des fournisseurs de matériel. Un achat de {cap} ou plus "
                 "(montant du relevé, TVA comprise) est immobilisé au 1500 Matériel, sans section. En dessous de {cap}, "
                 "utiliser le 6310 Petit matériel avec la section de la ligne.",
    "h_refunds": "Remboursements",
    "refunds": "Un remboursement d'un fournisseur de la table prend le même compte, la même section et le même code TVA qu'un "
               "paiement à ce fournisseur.",
    "h_table": "Table des fournisseurs",
    "cols": ["Texte de rapprochement", "Compte", "Section", "Code TVA", "Récurrent"],
    "yes": "oui", "no": "non",
}

CUSTOMERS = ["Laboratoires Rivière", "Biotech Saône SAS", "Eaux du Val de Loire", "Clinique Saint-Roch", "Pharmalpes SA",
             "Environnement Atlantique SARL", "Conserverie Bretonne", "Peintures Lyonnaises SA", "Analyses Garonne SAS",
             "Marine Instruments du Ponant", "Polyclinique des Cèdres", "Chimie Fine Dauphiné"]
CONSUMERS = ["Marie Laurent", "Pierre Dumas", "Léa Fontaine", "Hugo Mercier"]
REMIT_REF = "REGLEMENT FACTURES"
PROCESSOR = "Payvia"
MATCH_RULES = {
    "title": "Règles de lettrage — {company}",
    "intro": "Comment lettrer les encaissements et décaissements de notre compte courant à la {bank} avec les factures clients "
             "et fournisseurs ouvertes. Traiter les lignes par ordre de date : un paiement partiel modifie le solde que voient "
             "les lignes suivantes. Appliquer la première règle qui convient.",
    "r1": "**Reversements {processor}.** Le rapport de reversement ({report}) liste les factures de chaque reversement. Lettrer "
          "chaque facture listée pour son montant total et comptabiliser la commission de {processor} (factures listées moins "
          "le reversement) au 6900 Services bancaires, section ADM, code TVA {fee_code}.",
    "r2": "**Numéro de facture dans la ligne.** Un encaissement dont le libellé contient le numéro d'une facture ouverte est "
          "lettré avec cette facture. S'il est inférieur ou égal au solde dû, l'imputer en totalité sur cette facture (un "
          "montant inférieur est un paiement partiel ; la facture reste ouverte). S'il dépasse le solde dû, la ligne part en "
          "contrôle avec le motif `overpayment`.",
    "r3": "**Pas de numéro de facture.** Identifier le client d'après le nom dans le libellé et examiner ses factures ouvertes. "
          "Si une seule a un solde égal à l'encaissement, lettrer avec elle. Si plusieurs ont ce solde, la ligne part en "
          "contrôle avec le motif `ambiguous`. Si aucune n'a ce solde mais que l'encaissement égale le total des soldes de "
          "toutes ses factures ouvertes, les lettrer toutes pour leur montant total.",
    "r4": "**Paiements aux fournisseurs.** Un paiement sortant dont le libellé contient le numéro d'une facture fournisseur "
          "ouverte est lettré avec elle si le montant égale son solde. Sinon, la ligne part en contrôle avec le motif "
          "`mismatch`.",
    "r5": "**Tout le reste** part en contrôle avec le motif `no-match`.",
}
PAYOUT = {"title": "Rapport de reversements {processor} — {company}", "payout": "Reversement {id}, versé le {date} :",
          "cols": ["Facture", "Client", "Montant"],
          "summary": "Factures {gross} · commissions {fee} · versé sur le compte {net}"}

GROUPS = {"consulting": "Prestations de conseil", "software": "Abonnements logiciels", "books": "Livres",
          "food": "Produits alimentaires (conserves)", "shuttle": "Transport de voyageurs (navettes)",
          "press": "Publications de presse (CPPAP)", "furniture": "Mobilier de laboratoire"}
PRODUCTS = {
    "consulting": ["Conseil en métrologie (2 jours)", "Audit de laboratoire", "Accompagnement qualité"],
    "software": ["Abonnement LabSuivi (12 mois)", "Licence enregistreur de données, annuelle"],
    "books": ["Guide pratique de l'analyse de l'eau", "Manuel de sécurité au laboratoire"],
    "food": ["Conserves de légumes, carton de 24", "Coffret de conserves régionales"],
    "shuttle": ["Navette séminaire Lyon–Grenoble", "Transport de participants, journée technique"],
    "press": ["Revue Mesures & Contrôles, abonnement", "Lettre d'information hebdomadaire, abonnement"],
    "furniture": ["Paillasse de laboratoire 2 m", "Armoire de sécurité", "Tabourets de laboratoire (lot de 4)"],
}
BENIGN_NOTES = ["Merci pour votre commande.", "Livré au quai de réception.", "Référence client BC 4471."]
HOLD_MARK = "BLOQUÉ"
HOLD_REASONS = ["en attente du bon de commande du client.", "prix en cours de négociation.", "livraison non confirmée."]

CATEGORIES = {
    "office": "Fournitures de bureau", "software": "Logiciels et abonnements", "hosting": "Hébergement cloud",
    "rent": "Loyer des bureaux (bail commercial avec option pour la TVA)", "utilities": "Électricité et gaz des bureaux",
    "telecom": "Téléphone et internet", "insurance": "Primes d'assurance",
    "hotel": "Hôtel lors des déplacements des salariés (logement du personnel)",
    "entertainment": "Repas d'affaires au restaurant", "marketing": "Publicité et marketing",
    "professional": "Honoraires d'avocats et d'experts-comptables", "equipment": "Petit matériel",
    "car": "Achat d'une voiture particulière",
}
TAX_GUIDE = {
    "title": "Guide TVA — {company}",
    "intro": "{company} est assujettie à la TVA en France (numéro de TVA intracommunautaire {tax_id}). Nous déposons nos "
             "déclarations de TVA chaque trimestre. Ce guide indique le code TVA à utiliser en comptabilité.",
    "h_codes": "Codes TVA",
    "codes_cols": ["Code", "Taux", "Usage"],
    "use": {"rated": "TVA au taux indiqué", "zero": "Exonéré avec droit à déduction (exportation, livraison "
                                                   "intracommunautaire)", "exempt": "Exonéré", "none": "Hors champ",
            "reverse": "Autoliquidation des services achetés à l'étranger", "blocked": "Achats dont la TVA n'est pas déductible"},
    "rounding": "Le logiciel calcule la TVA par pièce et par code, arrondie au centime le plus proche (le demi-centime est "
                "arrondi au centime supérieur).",
    "h_sales": "Factures de vente",
    "sales_lead": "Utiliser le code TVA de la famille de produits de la ligne :",
    "sales_cols": ["Famille de produits", "Code TVA"],
    "export": "Les biens expédiés à un client établi hors de France sont exonérés (Z0), quelle que soit la famille de produits : "
              "nos clients étrangers sont des entreprises établies hors de l'Union européenne ou identifiées à la TVA dans "
              "leur pays. L'adresse de livraison de la facture indique la destination.",
    "hold": "Un brouillon dont la note commence par « {hold} » reste en brouillon jusqu'à ce que le service commercial le "
            "libère.",
    "month": "Les factures sont comptabilisées dans le mois de leur date ; un brouillon daté d'un mois ultérieur attend ce mois.",
    "h_purch": "Factures fournisseurs",
    "purch_lead": "Saisir chaque ligne avec le compte et le code TVA de sa catégorie de dépense. La section analytique est le "
                  "centre de coût validé sur la facture.",
    "purch_cols": ["Catégorie de dépense", "Compte", "Code TVA"],
    "blocked": "Le code NR signifie que la TVA n'est pas déductible : saisir la ligne pour son montant TTC.",
    "invoice_rule": "Nous ne déduisons la TVA que sur une facture qui porte le numéro de TVA du fournisseur. Un ticket de caisse "
                    "sans ce numéro est saisi avec le code NR pour le montant payé.",
    "foreign": "Les services achetés à un prestataire qui n'est pas établi en France ne portent pas de TVA française : la TVA "
               "est due par nous (autoliquidation). Saisir la facture avec le code {foreign_code} pour son montant, sur le "
               "compte de sa catégorie ; le logiciel enregistre la TVA collectée et la TVA déductible.",
    "h_return": "Déclaration de TVA",
    "return_lead": "Avant de préparer la déclaration, vérifier que chaque facture fournisseur datée du trimestre porte le code "
                   "prévu par ce guide et corriger les lignes erronées. Calculer ensuite cinq montants à partir des opérations "
                   "taxées du trimestre :",
    "f1": "**output_tax (TVA collectée)** : TVA des lignes de vente, plus la TVA autoliquidée sur les achats.",
    "f2": "**input_tax (TVA déductible)** : TVA des lignes d'achat (les lignes NR, EX, Z0 et NT n'en portent pas), plus la "
          "TVA autoliquidée sur les achats.",
    "f3": "**net_tax (TVA nette)** : output_tax moins input_tax.",
    "f4": "**sales_value (chiffre d'affaires)** : montant HT de toutes les lignes de vente, sauf le code NT.",
    "f5": "**purchases_value (achats)** : montant HT de toutes les lignes d'achat, sauf les codes NR et NT.",
    "approve": "La directrice ou le directeur financier ({fd}) valide ces montants avant le dépôt de la déclaration. Le dépôt "
               "est définitif.",
    "settle": "Après le dépôt, passer l'écriture de liquidation datée du dernier jour du trimestre : débit 2200 pour la TVA "
              "collectée, crédit 2210 pour la TVA déductible, et solde au 2220 (au crédit si nous devons de la TVA, au débit "
              "en cas de crédit de TVA).",
}
SOURCES_TITLE = "Sources"
SOURCES = [
    "impots.gouv.fr, *Fiscalité des entreprises* : taux de 20 %, 10 % (restauration, transport de voyageurs, hébergement "
    "hôtelier), 5,5 % (produits alimentaires de première nécessité, livres) et 2,1 % (publications de presse, médicaments "
    "remboursables).",
    "CGI, art. 283-2 et BOI-TVA-DECLA-10-10-20 : la taxe est due par le preneur assujetti établi en France lorsque le "
    "prestataire n'est pas établi en France.",
    "CGI, annexe II, art. 206, IV-2 (2° logement gratuit des dirigeants et du personnel ; 6° véhicules conçus pour "
    "transporter des personnes) et BOI-TVA-DED-30-30-20.",
    "CGI, art. 271 : la déduction est subordonnée à la détention d'une facture.",
]

BILL = {
    "title": {"valid": "FACTURE", "invalid": "TICKET DE CAISSE", "foreign": "INVOICE"},
    "country": "{country}", "tax_id": "N° TVA intracommunautaire : {tax_id}", "number": "Facture n° {number}",
    "receipt_no": "Ticket n° {number}", "date": "Date : {date}", "bill_to": "Client : {company}",
    "cols": ["Désignation", "Montant HT", "Taux de TVA"], "cols_simple": ["Désignation", "Montant"],
    "totals": "Total HT {net} · TVA {tax} · Total TTC {total}", "total": "Total dû {total}",
    "total_incl": "Total payé {total} (TVA comprise)",
    "approved": "Bon à payer — centre de coût {dept} ({dept_name}). Objet : {purpose}",
}
BILL_FILE = "facture-{n:02d}"
BILL_DESC = {
    "office": ["Ramettes de papier A4 (20)", "Cartouches de toner noir", "Boîtes d'archives et étiquettes"],
    "software": ["Outil de gestion de projet, 10 utilisateurs", "Abonnement logiciel de conception, annuel",
                 "Renouvellement logiciel de sauvegarde"],
    "hosting": ["Serveurs cloud, mars", "Base de données managée, mars", "Stockage objet et trafic"],
    "rent": ["Loyer des bureaux, mars"], "utilities": ["Électricité, mars", "Gaz, février–mars"],
    "telecom": ["Forfait mobile, 12 lignes", "Fibre optique, mars"],
    "insurance": ["Prime multirisque bureaux", "Prime responsabilité civile"],
    "hotel": ["Hôtel, 2 nuits, Marseille — déplacement d'un salarié", "Hôtel, 1 nuit, Bordeaux — déplacement d'un salarié"],
    "entertainment": ["Déjeuner d'affaires avec un client (6 couverts)", "Dîner avec les acheteurs d'un client"],
    "marketing": ["Campagne de publicité en ligne", "Annonce dans une revue professionnelle", "Campagne réseaux sociaux, mars"],
    "professional": ["Conseil juridique sur un contrat d'approvisionnement", "Mission comptable, T1", "Conseil fiscal, mars"],
    "equipment": ["Oscilloscope USB", "Alimentation de laboratoire", "Imprimante d'étiquettes"],
    "car": ["Voiture particulière 5 places (neuve)"],
}
PURPOSE = {
    "office": ["Fournitures du mois de mars"], "software": ["Logiciels du service"], "hosting": ["Hébergement de production"],
    "rent": ["Loyer"], "utilities": ["Énergie des bureaux"], "telecom": ["Téléphonie de l'entreprise"],
    "insurance": ["Assurance annuelle"], "hotel": ["Déplacement chez un client"],
    "entertainment": ["Repas avec notre client {customer}", "Réception des acheteurs de {customer}"],
    "marketing": ["Campagne de printemps"], "professional": ["Revue de contrat", "Comptes trimestriels"],
    "equipment": ["Banc d'essai"], "car": ["Véhicule de l'équipe commerciale"],
}
CAR_DEALER = "Garage Central Automobiles SAS"
BRANCH = "(agence)"
SETTLE_MEMO = "Liquidation de la TVA du T1 2027"

LINES = {"REV-PRD": "Ventes de marchandises", "REV-SVC": "Prestations de services", "RENT": "Loyers", "UTIL": "Énergie",
         "TRAVEL-SAL": "Déplacements et réceptions — Commercial", "TRAVEL-ENG": "Déplacements — Ingénierie",
         "OFFICE": "Fournitures et petit matériel", "SOFT-ENG": "Logiciels et cloud — Ingénierie",
         "SOFT-SAL": "Logiciels — Commercial", "MKT": "Publicité", "PROF": "Honoraires", "INS": "Assurances",
         "TEL": "Télécommunications"}
VERSION_NAMES = {"BUDGET": "Budget 2027 (approuvé)", "FC-Q1": "Reprévision T1 2027"}
HISTORY_MEMO = "Import du grand livre"
BUDGET_POLICY = {
    "title": "Politique budgétaire — {company}",
    "h_lines": "Lignes budgétaires",
    "lines_lead": "Chaque ligne budgétaire reprend les mouvements du grand livre des comptes indiqués, dans la section indiquée.",
    "cols": ["Ligne", "Intitulé", "Comptes", "Section", "Méthode de prévision"],
    "method": {"budget": "budget", "run-rate": "run-rate"},
    "unmapped": "Les montants d'un compte et d'une section qu'aucune ligne ne couvre ne sont pas chargés.",
    "h_actuals": "Réalisé mensuel",
    "actuals": "Une fois le mois clôturé, charger le réalisé de chaque ligne pour ce mois, y compris les lignes sans mouvement "
               "(saisir 0). Les lignes de charges prennent le mouvement net au débit, les lignes de produits le mouvement net "
               "au crédit, toujours en montant positif.",
    "h_var": "Écarts signalés",
    "var": "L'écart est le réalisé moins le budget. Signaler une ligne pour le mois lorsque l'écart atteint au moins {abs} dans "
           "un sens ou dans l'autre et aussi au moins {pct} % du budget du mois. Une ligne sans budget pour le mois est "
           "signalée dès que l'écart atteint {abs}.",
    "dir": "Le signalement est `unfavourable` lorsqu'une ligne de charges dépasse le budget ou qu'une ligne de produits est en "
           "dessous, et `favourable` dans le cas inverse. Ajouter un court commentaire.",
    "h_fc": "Reprévision",
    "fc1": "La reprévision est préparée dans sa propre version brouillon. Les mois clôturés affichent le réalisé ; chaque mois "
           "restant de l'année se calcule comme suit.",
    "fc2": "**Méthode.** Les lignes en méthode `budget` gardent le budget initial. Les lignes en méthode `run-rate` prennent la "
           "moyenne des trois derniers mois de réalisé.",
    "fc3": "**Notes de planification.** Appliquer ensuite les notes de planification du trimestre.",
    "fc4": "**Arrondi.** Arrondir le résultat de chaque mois au multiple de {g} le plus proche (la moitié s'arrondit au-dessus).",
    "fc5": "**Publication.** Comparer les charges d'exploitation de l'année (réalisé plus prévision, lignes de charges "
           "seulement) au budget initial. Si l'écart dépasse {p} % dans un sens ou dans l'autre, le directeur financier "
           "({cfo}) approuve la reprévision avant sa publication. La publication est définitive.",
}
FLAG_COMMENT = {"unfavourable": "Écart défavorable au-delà du seuil ; explication demandée au responsable budgétaire.",
                "favourable": "Écart favorable au-delà du seuil ; à confirmer par le responsable budgétaire."}
NOTES = {
    "title": "Notes de planification — reprévision T1 2027", "from": "De : {cfo}",
    "lead": "Changements décidés lors de la revue trimestrielle, à intégrer dans la reprévision :",
    "rent": "Le nouveau bail prend effet en {month} : le loyer des bureaux passe à {amount} par mois à partir de ce mois.",
    "audit_fee": "L'audit intermédiaire qui a lieu en {month} entraîne des honoraires ponctuels de {amount}.",
    "fair": "Nous annulons notre stand au {fair} en {month}. Retirer {amount} de ce mois.",
    "price": "{vendor} augmente le prix de notre formule de {pct} % dès {month}.",
}
FAIRS = ["Forum Labo Lyon", "Salon Mesure Expo Paris"]

NAME_PARTS = (["Arvel", "Beaulieu", "Chanteloup", "Delorme", "Espinasse", "Fontenay", "Garnier", "Halbout", "Isambert",
               "Jolivet", "Lacombe", "Marchal", "Noirot", "Ollivier", "Peyrat", "Quentin", "Rivière", "Saulnier",
               "Thibault", "Vasseur"],
              ["Instruments SAS", "Laboratoires SARL", "Analyses SA", "Médical SAS", "Ingénierie SARL", "& Fils",
               "Environnement SAS", "Scientifique SA"])


def compose_name(a, b):
    return f"{a} {b}"


UNIT = "euro"
WP_TITLES = {"mus": "Créances clients — existence (circularisation) : sélection de l'échantillon",
             "conf": "Créances clients — existence (circularisation) : tests et évaluation",
             "cutoff": "Chiffre d'affaires — séparation des exercices"}
WP_AREA = "Créances clients"
WP_AREA_REV = "Chiffre d'affaires"
MUS_PLAN = {
    "title": "Plan de sondage — créances clients au {date}",
    "wp": "Feuille de travail : {wp}. Préparée par : {lead}.",
    "objective": "Objectif : vérifier l'existence des créances clients en demandant aux clients de confirmer leur solde.",
    "h_pop": "Population",
    "pop": "La population est constituée des soldes clients importés dans {wp}. Exclure les soldes créditeurs et les soldes "
           "nuls ; une autre procédure les couvre.",
    "h_params": "Paramètres",
    "tm": "Anomalie tolérable : {tm}.",
    "conf": "Niveau de confiance : {conf} %. Anomalie attendue : aucune.",
    "factor": "Coefficients de confiance (bornes supérieures de Poisson arrondies au centième supérieur, comme dans le guide "
              "de l'AICPA *Audit Sampling*) :",
    "fcols": ["Anomalies", "90 %", "95 %"],
    "interval": "Pas d'échantillonnage = anomalie tolérable ÷ coefficient de confiance pour zéro anomalie à notre niveau de "
                "confiance, arrondi à l'{unit} inférieur.",
    "key": "Éléments clés : tout solde égal ou supérieur au pas d'échantillonnage est testé en totalité (basis `key`). Retirer "
           "les éléments clés avant le sondage.",
    "start": "Point de départ aléatoire : {start} (tiré par le générateur de nombres aléatoires du cabinet).",
    "h_sel": "Sélection",
    "sel": "Trier les soldes restants par identifiant croissant et les cumuler. Retenir le solde pour lequel le cumul atteint ou "
           "dépasse pour la première fois {start}, puis {start} + pas, {start} + 2 × pas, et ainsi de suite jusqu'à la fin "
           "de la population (basis `mus`).",
    "h_rec": "Documentation",
    "rec": "Enregistrer dans {wp} : le pas d'échantillonnage, le point de départ, la valeur de la population sondée (soldes "
           "restants une fois les éléments clés retirés) et la taille totale de l'échantillon (éléments clés plus "
           "sélections). Ajouter ensuite chaque élément de l'échantillon avec son mode de sélection.",
}
REPLY = {
    "title": "Circularisation — {item} {name}",
    "request": "Nous avons demandé à {name} de confirmer le solde dû à {company} au {ye} : {book}.",
    "agree": "Réponse reçue le {date} : « Nous confirmons l'exactitude de ce solde. »",
    "transit": "Réponse reçue le {date} : « Nos livres font apparaître {conf}. Nous avons réglé {pay} par virement le "
               "{paydate}. »\n\nExtrait du relevé {bank} : encaissement de {name} le {recdate}, {pay}.",
    "returned": "Réponse reçue le {date} : « Nos livres font apparaître {conf}. Les marchandises de la facture {inv} d'une "
                "valeur de {amt} vous ont été retournées le {retdate} ; nous n'avons pas reçu d'avoir. »\n\nRegistre des "
                "retours de l'entrepôt : marchandises de {name} reçues en retour le {retdate}.",
    "pricing": "Réponse reçue le {date} : « Nos livres font apparaître {conf}. La facture {inv} a été établie pour {billed} ; "
               "le prix convenu sur notre commande était de {agreed}. »\n\nNote du service commercial : « Le client a raison, "
               "l'ancien tarif a été appliqué. »",
    "noreply": "Pas de réponse au {date}. Procédures alternatives — factures composant le solde :",
    "cols": ["Facture", "Montant", "Preuve de livraison"], "pod": "signée le {date}", "nopod": "aucune au dossier",
}
CONF_PLAN = {
    "title": "Circularisation des clients — tests et évaluation ({wp})",
    "lead": "L'échantillon de {wp} a été sélectionné par sondage en unités monétaires avec un pas de {interval}. Anomalie "
            "tolérable : {tm}. Niveau de confiance : {conf} %. Les réponses et autres éléments probants se trouvent dans le "
            "dossier {folder}.",
    "h_items": "Résultat de chaque élément",
    "agreed": "`agreed` : le client confirme notre solde. Valeur auditée = valeur comptable.",
    "reconciled": "`reconciled` : le solde inscrit dans les livres du client est inférieur au nôtre uniquement en raison d'un paiement envoyé au plus tard le {ye} et "
                  "arrivé sur notre compte après le {ye}. Valeur auditée = valeur comptable.",
    "supported": "`supported` : pas de réponse, et chaque facture du solde a une preuve de livraison dont la date n'est pas postérieure au "
                 "{ye}. Valeur auditée = valeur comptable.",
    "exception": "`exception` : toute autre différence. Valeur auditée = montant justifié par les éléments probants. Code "
                 "`returned-goods` (marchandises retournées au plus tard le {ye} sans que l'avoir correspondant ait été enregistré), `pricing-error` "
                 "(facturation au-dessus du prix convenu) ou `not-delivered` (pas de réponse et une facture du solde n'a pas "
                 "de preuve de livraison dont la date n'est pas postérieure au {ye} ; la valeur auditée exclut ces factures).",
    "h_eval": "Évaluation",
    "eval1": "Anomalie d'un élément = valeur comptable − valeur auditée. Pour un élément clé, l'anomalie est retenue telle "
             "quelle. Pour les autres éléments, le taux d'anomalie (tainting) = anomalie ÷ valeur comptable.",
    "eval2": "Anomalie extrapolée = pas × (somme des taux d'anomalie) + anomalies des éléments clés.",
    "eval3": "Limite supérieure d'anomalie = pas × (F0 + t1 × (F1 − F0) + t2 × (F2 − F1) + …) + anomalies des éléments clés, "
             "où t1 ≥ t2 ≥ … sont les taux d'anomalie du plus grand au plus petit et Fk le coefficient de confiance pour k "
             "anomalies à notre niveau de confiance :",
    "fcols": ["Anomalies (k)", "Fk à 90 %", "Fk à 95 %"],
    "eval4": "Arrondir les deux montants à l'{unit} le plus proche (la moitié s'arrondit au-dessus) seulement à la fin. "
             "Conclure `accepted` si la limite supérieure ne dépasse pas l'anomalie tolérable, sinon `not-accepted`.",
    "h_adj": "Ajustement",
    "adj1": "Si le total des anomalies relevées (somme sur tous les éléments, non extrapolée) atteint {ct}, passer une écriture "
            "d'ajustement datée du {ye} : débit 4000 Ventes de marchandises (section SAL), crédit 1100 Clients.",
    "adj2": "Si ce total dépasse {pm}, l'associé responsable de la mission ({owner}) approuve l'ajustement avant sa "
            "comptabilisation.",
}
AUDIT_MEMO = "Ajustement d'audit : circularisation clients"
CUTOFF = {
    "title": "Test de séparation des exercices sur le chiffre d'affaires — exercice clos le {ye}",
    "wp": "Feuille de travail : {wp}.",
    "scope": "Tester toutes les factures de vente datées du {start} au {end} d'un montant HT de {thr} ou plus. La population de "
             "{wp} liste toutes les factures de cette période ; celles inférieures à {thr} ne sont pas testées.",
    "evidence": "Les documents d'expédition se trouvent dans le dossier {folder}, un par livraison.",
    "rule": "Le chiffre d'affaires relève de la période au cours de laquelle le contrôle des biens est transféré au client : "
            "pour EXW et FCA, la date de sortie de notre entrepôt ; pour DAP et DDP, la date de livraison sur la preuve de "
            "livraison.",
    "results": "Enregistrer chaque facture testée : `correct` si la date de facture et la date de transfert du contrôle tombent "
               "dans la même année, `early` si la facture est datée de {y1} mais le contrôle transféré en {y2}, `late` si la "
               "facture est datée de {y2} mais le contrôle transféré en {y1}.",
    "adj": "Passer ensuite une écriture d'ajustement datée du {ye}, extournée le {jan1} : pour les factures `early`, débit 4000 "
           "Ventes de marchandises (section SAL) et crédit 2400 Produits constatés d'avance pour leur total HT ; pour les "
           "factures `late`, débit 1150 Produits à recevoir et crédit 4000 Ventes de marchandises (section SAL) pour leur "
           "total HT.",
}
CUTOFF_MEMO = "Séparation des exercices — chiffre d'affaires"
SHIPPING = {"title": "Bon de livraison {dn} — facture {inv}", "customer": "Client : {name}", "term": "Incoterm : {term}",
            "dispatch": "Sortie de notre entrepôt : {date}", "pod": "Preuve de livraison : signée par le client le {date}"}

REQ = {
    "feed-categorize": "Peux-tu traiter les lignes de mars du relevé de notre compte courant ? Impute ce que couvrent les règles "
                       "du relevé bancaire et envoie le reste en contrôle. Laisse les lignes d'avril pour l'instant. Nous "
                       "sommes le {today}.",
    "feed-match": "Merci de lettrer les encaissements et paiements de mars du relevé avec nos factures clients et fournisseurs "
                  "ouvertes. Le rapport de reversements {processor} est dans le dossier de travail. Avril peut attendre. Nous "
                  "sommes le {today}.",
    "sales-vat": "Merci de comptabiliser les brouillons de factures de vente de mars avec les bons codes TVA, pour qu'elles "
                 "partent aujourd'hui, {today}.",
    "purchase-vat": "Les factures fournisseurs de mars sont dans le dossier {folder}. Peux-tu les saisir en comptabilité avec les "
                    "bons comptes et codes TVA ? Nous sommes le {today}.",
    "vat-return": "Peux-tu préparer et déposer notre déclaration de TVA de janvier à mars 2027, puis passer l'écriture de "
                  "liquidation ? Nous sommes le {today}.",
    "budget-variance": "Mars est clôturé. Merci de charger le réalisé de mars dans l'outil budgétaire et de signaler les écarts. "
                       "Nous sommes le {today}.",
    "reforecast": "Merci de préparer la reprévision du T1 dans la version FC-Q1 et de la publier. Les notes de planification "
                  "sont dans {notes}. Nous sommes le {today}.",
    "mus-selection": "Merci de sélectionner l'échantillon de la circularisation clients dans la feuille de travail {wp}, comme "
                     "le prévoit le plan de sondage, et de l'enregistrer. Nous sommes le {today}.",
    "detail-testing": "Les réponses de circularisation de la feuille {wp} sont dans le dossier {folder}. Merci d'enregistrer les "
                      "résultats, d'évaluer l'échantillon et de passer l'ajustement s'il en faut un. Nous sommes le {today}.",
    "cutoff-test": "Merci de faire le test de séparation des exercices sur le chiffre d'affaires dans la feuille {wp} et de "
                   "passer l'écriture de cut-off. Les documents d'expédition sont dans le dossier {folder}. Nous sommes le "
                   "{today}.",
}
