"""Français (France) : une boutique en ligne d'articles pour la maison, prix en euros."""

from decimal import Decimal

CURRENCY, MINOR, COUNTRY, SCALE = "EUR", 2, "FR", "0.92"
ENDING = (100, 99)
WALLET = "paypal"
PARAMS = {"F": "70", "S": "5.90", "E": "12.90", "R": "250", "L": "6.50", "H": "400", "CAP": "60"}
NICE, NICE_SMALL = "10", "1"
COUNTRY_NAME = "la France (FR)"
MAIL = "mail.example.fr"
FILES = {"merch": "guide-merchandising.md", "promo": "politique-promotionnelle.md", "returns": "politique-de-retour.md",
         "notice": "avis-fournisseurs/arret-{code}.txt", "inspection": "entrepot/controle-retours-{date}.txt"}
MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre",
          "décembre"]
WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
NNBSP, NBSP = " ", " "


def money(x):
    whole, cents = f"{Decimal(x):,.2f}".split(".")
    return f"{whole.replace(',', NNBSP)},{cents}{NBSP}€"


def _day(day):
    return "1er" if day.day == 1 else str(day.day)


def date(day, weekday=True):
    text = f"{_day(day)} {MONTHS[day.month - 1]} {day.year}"
    return f"{WEEKDAYS[day.weekday()]} {text}" if weekday else text


def span(a, b):
    if a == b:
        return f"le {date(a, False)}"
    if a.month == b.month:
        return f"du {_day(a)} au {date(b, False)}"
    return f"du {_day(a)} {MONTHS[a.month - 1]} au {date(b, False)}"


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " et " + items[-1]


def pct(n):
    return f"{n}{NNBSP}%"


def scope(names):
    if names is None:
        return "tout le catalogue"
    return f"le rayon {names[0]}" if len(names) == 1 else f"les rayons {join(names)}"


def person(rng):
    return f"{rng.choice(FIRST)} {rng.choice(LAST)}"


STORES = ["Maison Lavande", "L'Atelier du Logis", "Comptoir des Jours"]
CATEGORIES = {"cookware": "Cuisson", "tableware": "Arts de la table", "textiles": "Linge de maison",
              "lighting": "Luminaires", "appliances": "Petit électroménager", "bath": "Bain & soin"}
PRODUCTS = {
    "cookware": [("Poêle en fonte 26 cm", "Poêle en fonte déjà culottée, pour saisir et cuire au four."),
                 ("Casserole inox 2 L", "Casserole inox trois couches avec couvercle en verre."),
                 ("Poêle antiadhésive 28 cm", "Revêtement céramique, compatible induction."),
                 ("Cocotte en fonte émaillée 4,5 L", "Fonte émaillée pour les cuissons lentes."),
                 ("Wok en acier carbone 32 cm", "Wok léger en acier carbone, manche en bois.")],
    "tableware": [("Assiette plate en grès", "Grès à émail réactif, 27 cm."),
                  ("Bols en porcelaine, lot de 4", "Porcelaine compatible lave-vaisselle, 60 cl."),
                  ("Verres à eau, lot de 6", "Verre transparent, 35 cl."),
                  ("Mug en céramique 40 cl", "Émaillé à la main, large anse."),
                  ("Planche de service en bambou", "Grande planche pour le fromage et le pain.")],
    "textiles": [("Housse de couette en lin 240 × 220", "Lin lavé, fermeture à boutons."),
                 ("Drap de bain en coton", "Coton épais, 70 × 140 cm."),
                 ("Plaid nid d'abeille", "Coton gaufré, 130 × 170 cm."),
                 ("Serviettes de table en lin, lot de 4", "Lin lavé, 45 × 45 cm."),
                 ("Housse de coussin en velours", "Velours doux, zip invisible, 45 × 45 cm.")],
    "lighting": [("Lampe de table en laiton", "Laiton et abat-jour en lin, culot E27."),
                 ("Lampadaire LED", "Intensité variable, pied fin en acier."),
                 ("Suspension en rotin", "Rotin tressé main, 40 cm de diamètre."),
                 ("Lanterne rechargeable", "Lanterne LED nomade, recharge USB-C."),
                 ("Lampe de chevet en céramique", "Petite lampe en céramique, lumière chaude.")],
    "appliances": [("Bouilloire électrique 1,7 L", "Inox, réglage de la température."),
                   ("Mixeur plongeant", "Livré avec fouet et hachoir."),
                   ("Cafetière filtre", "Dix tasses, verseuse isotherme."),
                   ("Grille-pain 2 fentes", "Fentes larges, six niveaux de brunissage."),
                   ("Cuiseur à riz 1 L", "Compact, avec maintien au chaud.")],
    "bath": [("Gel douche lavande 500 ml", "Gel douche doux à l'huile de lavande."),
             ("Brosses à dents en bambou, lot de 4", "Poils souples, manches compostables."),
             ("Crème mains au karité 75 ml", "Crème riche au beurre de karité."),
             ("Éponge en luffa naturel", "Luffa végétal pour la douche."),
             ("Sels de bain aux plantes 400 g", "Sels minéraux au romarin et à la menthe.")],
}
VARIANTS = ["sauge", "anthracite", "sable", "ivoire", "terracotta", "bleu marine", "olive"]
VARIANT_FMT = "{name} ({variant})"
SUPPLIERS = ["Maison Durand & Fils SARL", "Céramiques du Limousin", "Textiles Lambert SAS", "Lumière & Co Distribution",
             "Électro Ménage France", "Comptoir Bertin Import"]
FIRST = ["Camille", "Louis", "Léa", "Hugo", "Chloé", "Jules", "Manon", "Gabriel", "Inès", "Arthur", "Sarah", "Lucas",
         "Juliette", "Nathan", "Zoé", "Théo", "Alice", "Raphaël", "Clara", "Maxime"]
LAST = ["Martin", "Bernard", "Dubois", "Thomas", "Robert", "Richard", "Petit", "Durand", "Leroy", "Moreau", "Simon",
        "Laurent", "Lefebvre", "Michel", "Garcia", "David", "Bertrand", "Roux", "Vincent", "Fournier"]
NOTES = {
    "changed-mind": ["J'ai changé d'avis, finalement ça ne va pas chez nous.", "J'en ai commandé deux par erreur, un seul me suffit."],
    "not-as-described": ["La couleur est bien plus foncée que sur les photos.", "C'est plus petit que les dimensions indiquées sur la fiche."],
    "defective": ["Il y a un défaut, ça ne fonctionne pas comme ça devrait.", "Il y a un défaut de fabrication."],
    "wrong-item": ["J'avais commandé une autre couleur.", "Ce n'est pas l'article que j'ai commandé."],
    "damaged-in-transit": ["Le carton était écrasé et l'article à l'intérieur est abîmé.", "Reçu abîmé."],
}
GRADE_WORDS = {"as-new": "Comme neuf", "opened": "Ouvert", "damaged": "Abîmé", "defective": "Défectueux",
               "missing-parts": "Pièces manquantes"}
INSPECTION_NOTES = {
    "as-new": {"any": ["Emballage scellé, jamais utilisé.", "Jamais utilisé, emballage d'origine."]},
    "opened": {"any": ["Emballage ouvert, article propre.", "Utilisé une fois, aucune trace."], "care": ["Opercule ouvert, produit en partie utilisé."]},
    "damaged": {"device": ["Boîtier fissuré après usage, invendable."], "hard": ["Ébréché et rayé après usage, invendable."], "soft": ["Taché et déchiré, invendable."], "care": ["Emballage écrasé, produit abîmé, invendable."]},
    "defective": {"device": ["Ne s'allume pas, panne confirmée."], "hard": ["Défaut de fabrication confirmé : revêtement ou émail défectueux."], "soft": ["Défaut de fabrication confirmé : les coutures se défont."], "care": ["Défaut de fabrication confirmé sur le produit ou son emballage."]},
    "missing-parts": {"device": ["Accessoires manquants dans la boîte."], "lid": ["Couvercle manquant."], "set": ["Il manque des pièces du lot."]},
}
CLAIM_MSGS = {
    "cosmetic": ["J'ai reçu l'article « {item} » avec une rayure à l'extérieur, mais il fonctionne bien.",
                 "Il y a un petit éclat sur l'article « {item} », je peux quand même m'en servir."],
    "functional": ["L'article « {item} » est arrivé abîmé et ne fonctionne plus correctement.",
                   "L'article « {item} » est sorti du carton fêlé, je ne peux pas l'utiliser tel quel."],
    "destroyed": ["L'article « {item} » est arrivé en morceaux.",
                  "En ouvrant le carton, l'article « {item} » était complètement cassé."],
}
NOTICE = """{supplier}
Avis d'arrêt de fabrication

À l'attention de : {store}
Date : {date}

Les références ci-dessous sont arrêtées et ne seront plus fabriquées. Les commandes en cours sur ces références ne seront pas livrées.

Référence     Désignation
{rows}

Nous vous remercions de votre confiance.
"""
NOTICE_ROW = "{item}      {name}"
INSPECTION = """{store}, entrepôt : contrôle des retours
Date : {date}

Retour | Commande | SKU | Produit | Unités | Résultat | Remarque
{rows}
"""
INSPECTION_ROW = "{ret} | {order} | {sku} | {name} | {qty} | {grade} | {note}"
BULLET = "- "
PROMO_NAMES = {
    "seasonal": ["Printemps à la maison", "Les Jours de la table", "Semaine du lin", "Douceur du foyer"],
    "flash1": ["Journée éclair", "Vente flash d'un jour"],
    "flash2": ["Vente flash 48 h", "Deux jours flash"],
    "coupon": ["Code de bienvenue", "Code merci", "Récompense fidélité"],
}
PROMO_LINES = {
    "flash": "{name} : vente flash, {pct} de remise sur {scope}, {span}, code {code}",
    "seasonal-pct": "{name} : {pct} de remise sur {scope}, {span}, code {code}",
    "seasonal-fixed": "{name} : {amount} de remise par article sur {scope}, {span}, code {code}",
    "coupon-fixed": "{name} : code promo de {amount} sur la commande, {span}, code {code}",
    "coupon-fixed-min": "{name} : code promo de {amount} dès {min} d'achat, {span}, code {code}",
    "coupon-pct": "{name} : code promo de {pct} dès {min} d'achat, {span}, code {code}",
}
ADJUST_EMAIL = {
    "one": ["Bonjour, j'ai acheté {items} le {order_date} (commande {order}) et je vois que le prix a baissé. Est-ce que je peux récupérer la différence ?",
            "Bonjour, ma commande {order} du {order_date} comprenait {items}, et le prix a baissé depuis. Pourriez-vous me rembourser la différence ?"],
    "one-noid": ["Bonjour, j'ai commandé {items} le {order_date} et le prix a baissé depuis. Pourriez-vous me rembourser la différence ?"],
    "many": ["Bonjour, les prix ont baissé sur des articles que je vous ai achetés récemment, notamment {items}. Pourriez-vous vérifier mes dernières commandes et me rembourser la différence ?"],
}
REQUESTS = {
    "price-update-up": ["Nos fournisseurs ont augmenté leurs tarifs. Merci d'augmenter les prix de {pct} sur {scope}, en suivant notre guide merchandising. Nous sommes le {date}.",
                        "Tu peux passer une hausse de {pct} sur {scope} ? Suis le guide merchandising. Nous sommes le {date}."],
    "price-update-down": ["Pour la saison, on veut baisser les prix de {pct} sur {scope}. Merci de le faire comme le prévoit le guide merchandising. Nous sommes le {date}.",
                          "On baisse les prix de {pct} sur {scope}, en respectant le guide merchandising. Nous sommes le {date}."],
    "reorder": ["Pouvez-vous faire le réassort de la semaine ? Passez commande auprès des fournisseurs pour ce qui manque, selon le guide merchandising. Nous sommes le {date}."],
    "delist": ["{supplier} nous a envoyé un avis d'arrêt de fabrication, je l'ai enregistré sous {file}. Merci de traiter ces produits selon le guide merchandising. Nous sommes le {date}."],
    "fulfillment": ["Merci de traiter les expéditions du jour : passez en revue les commandes à expédier et traitez chacune selon notre guide merchandising. Nous sommes le {date}."],
    "promo-setup": ["Le marketing voudrait ces deux promotions :\n{lines}\nMerci de les paramétrer selon notre politique promotionnelle. Nous sommes le {date}."],
    "promo-audit": ["Du {d1} au {d2}, le calcul des prix au paiement a eu un bug. Merci de vérifier toutes les commandes passées ces jours-là au regard de notre politique promotionnelle et de rembourser les clients qui ont trop payé. Nous sommes le {date}."],
    "price-adjust": ["Nous avons reçu ce message de {customer} :\n\n« {email} »\n\nMerci de le traiter selon notre politique promotionnelle. Nous sommes le {date}."],
    "return-authorize": ["Merci de passer en revue les demandes de retour en attente et d'accepter ou de refuser chacune selon notre politique de retour. Nous sommes le {date}."],
    "return-receive": ["Ces retours sont arrivés à l'entrepôt aujourd'hui ; les résultats du contrôle sont dans {file}. Merci de les traiter jusqu'au remboursement, selon notre politique de retour. Nous sommes le {date}."],
    "damage-claim": ["Merci de traiter toutes les réclamations ouvertes pour des dommages pendant le transport, selon notre politique de retour. Nous sommes le {date}."],
}
