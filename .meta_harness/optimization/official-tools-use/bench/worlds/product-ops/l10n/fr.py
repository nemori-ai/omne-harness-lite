"""法语语言包：产品与运营世界里人看得见、打得出的全部文字。

每种语言一个包（l10n/<语言>.py），结构与这份相同：同样的名字、同样的键、表的长度相同（造题的随机数按下标取，表长一变，
同一个种子造出的世界就变了）。gen.py 按内部键（英文标题、英文活动名……）挑选，再从包里取这种语言的文字；机器标识
（工单号、枚举值、编号、人的登录名）一律 ASCII，不进包。文字照那种语言的人自己会怎样写来写，不逐字翻译。
"""

LANG = "fr"
SEP = " "  # 两句话之间

# ----------------------------------------------------------------------------------------------- people

FIRST = [  # (名, 登录名里用的 ASCII, 性别 m/f)；50 个，名彼此不同
    ("Camille", "camille", "f"), ("Thomas", "thomas", "m"), ("Léa", "lea", "f"), ("Nicolas", "nicolas", "m"),
    ("Manon", "manon", "f"), ("Julien", "julien", "m"), ("Chloé", "chloe", "f"), ("Maxime", "maxime", "m"),
    ("Sarah", "sarah", "f"), ("Antoine", "antoine", "m"), ("Inès", "ines", "f"), ("Alexandre", "alexandre", "m"),
    ("Juliette", "juliette", "f"), ("Guillaume", "guillaume", "m"), ("Clara", "clara", "f"), ("Romain", "romain", "m"),
    ("Émilie", "emilie", "f"), ("Kévin", "kevin", "m"), ("Pauline", "pauline", "f"), ("Hugo", "hugo", "m"),
    ("Marion", "marion", "f"), ("Lucas", "lucas", "m"), ("Laura", "laura", "f"), ("Baptiste", "baptiste", "m"),
    ("Margaux", "margaux", "f"), ("Quentin", "quentin", "m"), ("Céline", "celine", "f"), ("Mathieu", "mathieu", "m"),
    ("Aurélie", "aurelie", "f"), ("Florian", "florian", "m"), ("Sophie", "sophie", "f"), ("Benoît", "benoit", "m"),
    ("Élodie", "elodie", "f"), ("Sébastien", "sebastien", "m"), ("Anaïs", "anais", "f"), ("Jérôme", "jerome", "m"),
    ("Mathilde", "mathilde", "f"), ("Karim", "karim", "m"), ("Charlotte", "charlotte", "f"), ("Mehdi", "mehdi", "m"),
    ("Lucie", "lucie", "f"), ("Olivier", "olivier", "m"), ("Nadia", "nadia", "f"), ("Vincent", "vincent", "m"),
    ("Yasmine", "yasmine", "f"), ("Arnaud", "arnaud", "m"), ("Amandine", "amandine", "f"), ("Clément", "clement", "m"),
    ("Hélène", "helene", "f"), ("Théo", "theo", "m"),
]
LAST = [  # (姓, ASCII)；30 个
    ("Martin", "martin"), ("Bernard", "bernard"), ("Dubois", "dubois"), ("Durand", "durand"), ("Lefèvre", "lefevre"),
    ("Moreau", "moreau"), ("Laurent", "laurent"), ("Simon", "simon"), ("Michel", "michel"), ("Garcia", "garcia"),
    ("Roux", "roux"), ("Fournier", "fournier"), ("Girard", "girard"), ("Bonnet", "bonnet"), ("Dupont", "dupont"),
    ("Lambert", "lambert"), ("Fontaine", "fontaine"), ("Rousseau", "rousseau"), ("Mercier", "mercier"), ("Blanc", "blanc"),
    ("Guérin", "guerin"), ("Faure", "faure"), ("Chevalier", "chevalier"), ("Gauthier", "gauthier"), ("Perrin", "perrin"),
    ("Morel", "morel"), ("Benali", "benali"), ("Nguyen", "nguyen"), ("Diallo", "diallo"), ("Lemaire", "lemaire"),
]


def person(first, last):
    """name：名册上的全名；id：登录名（ASCII，名彼此不同所以不重）；call：同事在消息里怎样称呼他；sign：他发消息时的落款。"""
    return {"name": f"{first[0]} {last[0]}", "id": f"{first[1]}.{last[1]}", "call": first[0], "sign": first[0],
            "gender": first[2]}


# ----------------------------------------------------------------------------------------------- calendar

HOLIDAYS = [("2026-12-25", "Noël"), ("2027-01-01", "Jour de l'An"), ("2027-03-29", "Lundi de Pâques")]
WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]
MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre",
          "décembre"]


def holidays_text():
    import datetime as dt
    return join(f"{name} ({full_date(dt.date.fromisoformat(d))})" for d, name in HOLIDAYS)


def nice(d):  # 星期与日期：Monday 23 November
    return f"{WEEKDAYS[d.weekday()]} {short(d)}"


def today_line(d):  # 用户先说今天是哪天：Nous sommes le lundi 16 novembre.
    return f"Nous sommes le {nice(d)}."


def short(d):  # 23 November
    return f"{'1er' if d.day == 1 else d.day} {MONTHS[d.month - 1]}"


def full_date(d):  # 带年份：Monday 23 November 2026
    return f"{nice(d)} {d.year}"


def month(d):  # 一个月的名字：October
    return MONTHS[d.month - 1]


def week(d):  # 从周一 d 开始的那一周
    return f"la semaine du {short(d)}"


def join(items):
    items = list(items)
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " et " + items[-1]


# ----------------------------------------------------------------------------------------------- company vocabulary

TEAMS = {"MOB": "Mobile", "WEB": "Web", "PLT": "Plateforme", "GRW": "Growth", "BIL": "Facturation"}
CHANNELS = {"email": "e-mail", "push": "notification push", "in-app": "message in-app"}
QUEUES = {"MOB": "Backlog de l'équipe Mobile", "WEB": "Backlog de l'équipe Web", "PLT": "Backlog de l'équipe Plateforme",
          "GRW": "Backlog de l'équipe Growth", "BIL": "Backlog de l'équipe Facturation",
          "product": "Product managers (demandes de fonctionnalités)", "billing-support": "Support facturation",
          "support": "Support client général"}
DASHBOARDS = {"DB-GROWTH": "Croissance hebdo", "DB-HEALTH": "Santé produit", "DB-LEAD": "CODIR mensuel"}
TILES = {"dau": "DAU", "wau": "WAU", "mau": "MAU", "new_signups": "Nouvelles inscriptions", "d1_retention": "Rétention J1",
         "d7_retention": "Rétention J7", "trial_conversion": "Conversion des essais", "stickiness": "Adhérence (DAU/MAU)"}
METRICS = {"dau": "Utilisateurs actifs quotidiens", "wau": "Utilisateurs actifs hebdomadaires",
           "mau": "Utilisateurs actifs mensuels", "new_signups": "Nouvelles inscriptions", "d1_retention": "Rétention à J1",
           "d7_retention": "Rétention à J7", "trial_conversion": "Conversion des essais en abonnement payant",
           "stickiness": "Adhérence (DAU/MAU)"}
METRIC_REVIEW_NOTE = "Validé lors de la revue des métriques d'octobre."
SEGMENT_EDITOR = "(créé dans l'éditeur de segments)"

# ----------------------------------------------------------------------------------------------- tickets

BANK = {  # 内部键（英文标题）: (标题, 发版说明里的一句；任务与杂务没有)
    'Tables in notes': ("Tableaux dans les notes", "Ajoutez un tableau à n'importe quelle note avec le nouveau bouton Tableau."),
    'Highlighter colours': ("Couleurs de surlignage", "Surlignez votre texte en cinq couleurs."),
    'Slash command menu': ("Menu des commandes slash", "Tapez / pour insérer des titres, des listes, des tableaux et plus encore."),
    'Faster loading of long notes': ("Chargement plus rapide des notes longues", "Les notes longues s'ouvrent jusqu'à deux fois plus vite."),
    'Smarter paste from web pages': ("Collage plus intelligent depuis les pages web", "Le contenu collé depuis une page web conserve ses titres et ses listes."),
    'Word count in the status bar': ("Nombre de mots dans la barre d'état", "La barre d'état affiche désormais le nombre de mots de la note."),
    'Undo removes more than the last change': ("Annuler efface plus que la dernière modification", "La commande Annuler ne revient plus que sur votre dernière modification."),
    'Pasting from Word loses bullet indentation': ("Le collage depuis Word perd l'indentation des puces", "Les listes à puces collées depuis Word conservent leur indentation."),
    'Cursor jumps to start after inserting an image': ("Le curseur revient au début après l'insertion d'une image", "Le curseur reste à sa place quand vous insérez une image."),
    'Upgrade the editor framework to v4': ("Passer le framework de l'éditeur en v4", ""),
    'Remove legacy formatting toolbar code': ("Supprimer l'ancien code de la barre de mise en forme", ""),
    'Keyboard shortcut cheat sheet': ("Aide-mémoire des raccourcis clavier", "Un nouvel aide-mémoire dans l'app web liste tous les raccourcis clavier."),
    'Drag notes between notebooks': ("Glisser des notes d'un carnet à l'autre", "Faites glisser vos notes d'un carnet à l'autre dans la barre latérale."),
    'Remember sidebar width': ("Mémoriser la largeur de la barre latérale", "L'app web retient la largeur que vous avez donnée à la barre latérale."),
    'Faster first load on slow connections': ("Premier chargement plus rapide sur les connexions lentes", "L'app web démarre plus vite sur les connexions lentes."),
    'Blank page in Firefox': ("Page blanche dans Firefox", "L'app web se charge de nouveau dans Firefox."),
    'Dark mode text unreadable in tables': ("Texte illisible dans les tableaux en mode sombre", "Le texte des tableaux est bien lisible en mode sombre."),
    'Print view cuts off the last page': ("L'aperçu avant impression coupe la dernière page", "L'impression d'une note ne coupe plus sa dernière page."),
    'Move the web build to the new CI runners': ("Migrer le build web vers les nouveaux runners de CI", ""),
    'Add error tracking to the settings page': ("Ajouter le suivi des erreurs sur la page des paramètres", ""),
    'Lock screen widget': ("Widget pour l'écran verrouillé", "Ajoutez un widget avec vos notes épinglées sur l'écran verrouillé."),
    'Apple Watch checklist app': ("App Apple Watch pour les checklists", "Consultez et cochez vos checklists sur l'Apple Watch."),
    'Haptic feedback on checklist items': ("Retour haptique sur les éléments de checklist", "Cocher un élément de checklist déclenche désormais une légère vibration."),
    'Faster launch on older iPhones': ("Lancement plus rapide sur les anciens iPhone", "L'app s'ouvre plus vite sur les anciens iPhone."),
    'Keyboard covers the last line while typing': ("Le clavier masque la dernière ligne pendant la saisie", "Sur iPhone et iPad, le clavier ne masque plus la ligne que vous êtes en train de taper."),
    'Home screen widget shows deleted notes': ("Le widget de l'écran d'accueil affiche des notes supprimées", "Le widget de l'écran d'accueil n'affiche plus les notes supprimées."),
    'Share sheet freezes with large images': ("La feuille de partage se fige avec les grandes images", "Partager de grandes images vers une note ne fige plus l'app."),
    'Drop iOS 16 support code': ("Supprimer le code de prise en charge d'iOS 16", ""),
    'Update App Store screenshots': ("Mettre à jour les captures d'écran de l'App Store", ""),
    'Home screen widget for Android': ("Widget d'écran d'accueil pour Android", "Ajoutez sur Android un widget d'écran d'accueil avec vos notes épinglées."),
    'Quick note tile in quick settings': ("Raccourci Note rapide dans les Réglages rapides", "Créez une note depuis le panneau des Réglages rapides."),
    'Material You colours': ("Couleurs Material You", "L'app reprend désormais les couleurs Material You de votre téléphone."),
    'Smaller app download': ("Téléchargement de l'app plus léger", "L'app Android est environ un tiers plus légère à télécharger."),
    'Crash when opening a note with a PDF attachment': ("Plantage à l'ouverture d'une note avec un PDF joint", "Ouvrir une note avec un PDF en pièce jointe ne ferme plus l'app."),
    'Dark mode resets to light after restart': ("Le mode sombre repasse en clair après un redémarrage", "Votre réglage du mode sombre est conservé après un redémarrage."),
    'Back button closes the note without saving': ("Le bouton Retour ferme la note sans enregistrer", "Le bouton Retour enregistre désormais votre note avant de la fermer."),
    'Migrate to the new Android build plugin': ("Migrer vers le nouveau plugin de build Android", ""),
    'Raise the target SDK to 35': ("Passer le SDK cible à 35", ""),
    'Choose which notebooks sync to your phone': ("Choisir les carnets synchronisés sur le téléphone", "Choisissez les carnets à conserver sur votre téléphone."),
    'Faster sync for large notebooks': ("Synchronisation plus rapide des gros carnets", "Les gros carnets se synchronisent jusqu'à trois fois plus vite."),
    'Sync status indicator': ("Indicateur d'état de la synchronisation", "Une petite icône indique désormais quand vos notes se synchronisent."),
    'Offline edits lost after reconnecting': ("Modifications hors ligne perdues après la reconnexion", "Les modifications faites hors ligne sont conservées quand vous vous reconnectez."),
    'Notes duplicated after syncing two devices': ("Notes en double après la synchronisation de deux appareils", "Les notes ne sont plus dupliquées quand deux appareils se synchronisent."),
    'Sync stalls on notes with large attachments': ("La synchronisation bloque sur les notes avec de grosses pièces jointes", "Les notes avec de grosses pièces jointes se synchronisent sans blocage."),
    'Sync protocol v3 migration': ("Migration vers le protocole de synchronisation v3", ""),
    'Sharded storage for attachments': ("Sharding du stockage des pièces jointes", ""),
    'Clean up old sync tombstones': ("Purger les anciens marqueurs de suppression de la synchro", ""),
    'Search inside attached PDFs': ("Recherche dans les PDF joints", "La recherche porte désormais aussi sur le contenu des PDF joints."),
    'Saved searches': ("Recherches enregistrées", "Enregistrez une recherche et relancez-la depuis la barre latérale."),
    'Search results show matching text': ("Extrait du texte trouvé dans les résultats de recherche", "Les résultats de recherche affichent le passage correspondant."),
    'Typo-tolerant search': ("Recherche tolérante aux fautes de frappe", "La recherche trouve vos notes même quand un mot est mal orthographié."),
    'Search misses words with accents': ("La recherche ne trouve pas les mots accentués", "La recherche trouve désormais les mots accentués, comme « café »."),
    'Search ignores notes in shared notebooks': ("La recherche ignore les notes des carnets partagés", "La recherche inclut désormais les notes des carnets partagés."),
    'Reindex search after the tokenizer change': ("Réindexer la recherche après le changement de tokenizer", ""),
    'Remove old search API endpoints': ("Supprimer les anciens endpoints de l'API de recherche", ""),
    'Export a notebook to Word': ("Exporter un carnet au format Word", "Exportez un carnet entier au format Word."),
    'Scheduled backups to cloud storage': ("Sauvegardes programmées vers le cloud", "Sauvegardez automatiquement vos notes chaque semaine dans votre stockage cloud."),
    'Export keeps note links': ("L'export conserve les liens entre notes", "Les liens entre vos notes fonctionnent toujours dans les fichiers exportés."),
    'Faster PDF export': ("Export PDF plus rapide", "L'export PDF des notes longues est deux fois plus rapide."),
    'PDF export cuts off wide images': ("L'export PDF coupe les images larges", "Les images larges tiennent désormais dans la page des exports PDF."),
    'Markdown export drops checkbox state': ("L'export Markdown perd l'état des cases à cocher", "Les cases cochées restent cochées dans les exports Markdown."),
    'Retire the legacy export service': ("Décommissionner l'ancien service d'export", ""),
    'Lower latency in South America': ("Latence réduite en Amérique du Sud", "Les notes se chargent plus vite en Amérique du Sud."),
    'Faster attachment downloads in Asia': ("Téléchargement plus rapide des pièces jointes en Asie", "Les pièces jointes se téléchargent plus vite en Asie."),
    'Image uploads time out in India': ("Timeout sur l'envoi d'images en Inde", "L'envoi d'images n'échoue plus par dépassement de délai en Inde."),
    'Move attachments to the new storage cluster': ("Migrer les pièces jointes vers le nouveau cluster de stockage", ""),
    'Rate limiting for the public API': ("Rate limiting sur l'API publique", ""),
    'Add a second region for disaster recovery': ("Ajouter une seconde région pour le plan de reprise d'activité", ""),
    'Rotate TLS certificates automatically': ("Rotation automatique des certificats TLS", ""),
    'Share with edit rights without an account': ("Partage avec droits de modification sans compte", "Les personnes sans compte peuvent désormais modifier une note que vous partagez avec elles."),
    'Comments on shared notes': ("Commentaires sur les notes partagées", "Commentez n'importe quelle ligne d'une note partagée."),
    'Expiring share links': ("Liens de partage avec date d'expiration", "Les liens de partage peuvent désormais expirer à la date de votre choix."),
    'Invite by e-mail from the share menu': ("Inviter par e-mail depuis le menu de partage", "Invitez des personnes par e-mail directement depuis le menu de partage."),
    'Shared link shows note not found': ("Le lien partagé affiche « note introuvable »", "Les liens partagés s'ouvrent correctement chez les personnes à qui vous les envoyez."),
    'Collaborator avatars missing in shared notebooks': ("Avatars des collaborateurs absents dans les carnets partagés", "Les photos des collaborateurs s'affichent de nouveau dans les carnets partagés."),
    'Remove the old share link format': ("Supprimer l'ancien format des liens de partage", ""),
    'Import notes from Evernote during setup': ("Import des notes Evernote pendant la configuration", "Récupérez vos notes Evernote dès la configuration de Brightnote."),
    'Starter templates on first launch': ("Modèles de départ au premier lancement", "Choisissez un modèle de départ à la première ouverture de l'app."),
    'Shorter sign-up form': ("Formulaire d'inscription raccourci", "L'inscription ne demande plus que deux champs au lieu de cinq."),
    'Personalised welcome e-mail': ("E-mail de bienvenue personnalisé", "Votre e-mail de bienvenue suggère désormais des modèles adaptés à votre façon de travailler."),
    'Welcome tour stuck on step 3': ("La visite de bienvenue reste bloquée à l'étape 3", "La visite de bienvenue ne reste plus bloquée à la troisième étape."),
    'Experiment framework for onboarding screens': ("Framework d'expérimentation pour les écrans d'onboarding", ""),
    'Remove the old tutorial videos': ("Retirer les anciens tutoriels vidéo", ""),
    'Daily reminder digest e-mail': ("E-mail récapitulatif quotidien des rappels", "Recevez chaque matin un e-mail avec les rappels de la journée."),
    'Snooze reminders from the notification': ("Reporter un rappel depuis la notification", "Reportez un rappel directement depuis sa notification."),
    'Quiet hours for notifications': ("Plages de silence pour les notifications", "Définissez des plages horaires pendant lesquelles aucune notification n'est envoyée."),
    'Reminders arrive an hour late': ("Les rappels arrivent avec une heure de retard", "Les rappels sont de nouveau ponctuels après le changement d'heure."),
    'Duplicate push notifications for shared edits': ("Notifications push en double pour les modifications partagées", "Vous ne recevez plus qu'une notification par modification partagée, au lieu de deux."),
    'Migrate push sending to the new provider': ("Migrer l'envoi des push vers le nouveau fournisseur", ""),
    'Annual plan with two months free': ("Offre annuelle avec deux mois offerts", "Choisissez l'offre Pro annuelle avec deux mois offerts."),
    'Team billing for up to 10 seats': ("Facturation d'équipe jusqu'à 10 licences", "Payez jusqu'à 10 licences Pro sur une seule facture."),
    'Update the payment card in the app': ("Modifier la carte de paiement dans l'app", "Modifiez votre carte de paiement dans les réglages de l'app."),
    'Invoices with company name and VAT number': ("Factures avec raison sociale et numéro de TVA", "Ajoutez la raison sociale et le numéro de TVA de votre entreprise sur vos factures."),
    'Receipt shows the wrong currency symbol': ("Le reçu affiche le mauvais symbole monétaire", "Les reçus affichent le bon symbole monétaire."),
    'Plan change not applied until next login': ("Changement d'offre appliqué seulement à la connexion suivante", "Les changements d'offre s'appliquent désormais immédiatement."),
    'Archive old payment provider webhooks': ("Archiver les anciens webhooks du prestataire de paiement", ""),
    'Tax rate update for 2027': ("Mise à jour des taux de TVA pour 2027", ""),
}
PHASES = {"design": "conception", "backend": "backend", "client": "côté client", "rollout": "déploiement",
          "QA pass": "recette", "follow-ups": "suivi", "spike": "étude technique", "docs": "documentation"}


def piece(title, phase):  # 大工单拆出的一块
    return f"{title} : {phase}"


def description(title, code):  # 工单描述；code 是内部代号（拉丁字母，不翻译），没有时为 None
    return title + "." + (f" Fait partie du projet {code}." if code else "")


def bug_report(title):  # 没有现成原话的 bug 被反馈时的那句话
    return f"{title}."


# ----------------------------------------------------------------------------------------------- feedback

FEEDBACK = {  # 内部键: 两种说法；每条只描述这一个问题
    'Undo removes more than the last change': [
        "Quand je fais Annuler, ça efface tout le paragraphe au lieu du dernier mot que j'ai tapé.",
        "Le Ctrl+Z est beaucoup trop violent : un seul retour en arrière et la moitié de ma note disparaît, pas juste ma dernière modif.",
    ],
    'Pasting from Word loses bullet indentation': [
        "Quand je colle une liste à puces depuis Word, toutes les sous-puces se retrouvent au même niveau.",
        "Je copie des puces imbriquées d'un document Word dans une note et toute l'indentation saute.",
    ],
    'Cursor jumps to start after inserting an image': [
        "À chaque fois que j'ajoute une photo dans une note, mon curseur repart tout en haut.",
        "Après avoir inséré une image, le curseur revient au début de la note et je dois redescendre.",
    ],
    'Blank page in Firefox': [
        "L'appli web affiche juste une page blanche sous Firefox. Sur Chrome ça marche très bien.",
        "brightnote.app ne se charge pas du tout dans Firefox. Écran blanc, rien ne se passe.",
    ],
    'Keyboard covers the last line while typing': [
        "Sur mon iPhone, le clavier cache la ligne que je tape quand je suis en bas d'une note.",
        "App iPad : quand j'écris à la fin d'une longue note, le texte passe derrière le clavier.",
    ],
    'Home screen widget shows deleted notes': [
        "Le widget sur l'écran d'accueil de mon iPhone affiche encore des notes que j'ai supprimées il y a plusieurs jours.",
        "Mon widget iOS sur l'écran d'accueil continue d'afficher une note que j'ai supprimée la semaine dernière.",
    ],
    'Crash when opening a note with a PDF attachment': [
        "L'appli Android se ferme à chaque fois que j'ouvre une note qui a un PDF en pièce jointe.",
        "Sur mon Samsung, l'appli plante dès que je touche une note avec un PDF dedans.",
    ],
    'Dark mode resets to light after restart': [
        "Sur Android, le mode sombre repasse tout seul en clair à chaque fois que je relance l'appli.",
        "Mon Pixel oublie le réglage du mode sombre dès que je ferme Brightnote.",
    ],
    'Back button closes the note without saving': [
        "Sur mon téléphone Android, si j'appuie sur Retour pendant que j'écris, ce que je viens de taper est perdu.",
        "Android : quand je touche le bouton Retour, la note se ferme et mes dernières modifs ne sont pas enregistrées.",
    ],
    'Offline edits lost after reconnecting': [
        "J'ai modifié des notes dans l'avion sans connexion et tout avait disparu une fois de retour en ligne.",
        "Les modifs que je fais hors ligne disparaissent quand mon ordi se reconnecte.",
    ],
    'Notes duplicated after syncing two devices': [
        "Depuis que mon téléphone et mon ordi se sont synchronisés, chaque note apparaît en double.",
        "Tout à coup j'ai deux exemplaires de chaque note après avoir synchronisé ma tablette.",
    ],
    'Search misses words with accents': [
        "Quand je cherche « crème brûlée », rien ne sort, alors que j'ai plusieurs notes avec ces mots.",
        "La recherche ne trouve pas les mots avec des accents, genre « été » ou « Noël ».",
    ],
    'Search ignores notes in shared notebooks': [
        "La recherche ne trouve que mes propres notes. Rien ne remonte des carnets que mon équipe partage avec moi.",
        "Les notes des carnets partagés n'apparaissent jamais dans les résultats de recherche.",
    ],
    'PDF export cuts off wide images': [
        "Quand j'exporte une note en PDF, les images larges sont coupées à droite.",
        "Les PDF exportés coupent la moitié de mes captures d'écran.",
    ],
    'Markdown export drops checkbox state': [
        "L'export en Markdown transforme toutes mes cases cochées en cases vides.",
        "Quand j'exporte en Markdown, les éléments de ma checklist que j'avais cochés ressortent décochés.",
    ],
    'Image uploads time out in India': [
        "Depuis Pondichéry, l'envoi de photos dans mes notes part en timeout à chaque fois.",
        "Ici à Bangalore, les envois d'images échouent sans arrêt avec une erreur de délai dépassé.",
    ],
    'Shared link shows note not found': [
        "J'ai envoyé un lien de partage à une collègue et elle tombe juste sur « note introuvable ».",
        "Chaque lien que je partage ouvre une page « note introuvable » chez la personne qui le reçoit.",
    ],
    'Collaborator avatars missing in shared notebooks': [
        "Dans notre carnet partagé, je ne vois plus qui d'autre est dedans. Les petites photos de profil ont disparu.",
        "Les photos des collaborateurs ont disparu de tous mes carnets partagés.",
    ],
    'Welcome tour stuck on step 3': [
        "La visite de bienvenue s'est figée à la troisième étape et impossible de la fermer.",
        "Je suis nouvelle et le tuto de départ est bloqué à l'étape 3, rien ne réagit quand je touche l'écran.",
    ],
    'Reminders arrive an hour late': [
        "Depuis le changement d'heure, tous mes rappels arrivent avec une heure de retard.",
        "Mes rappels s'affichent une heure après l'heure que j'ai réglée.",
    ],
    'Duplicate push notifications for shared edits': [
        "Je reçois chaque notification en double quand quelqu'un modifie une note qu'on partage.",
        "Chaque modif que mon conjoint fait dans notre liste partagée m'envoie deux notifications push identiques.",
    ],
    'Tables in notes': [
        "Ajoutez des tableaux svp ! J'ai besoin de mettre des tableaux simples dans mes comptes rendus de réunion.",
        "J'adorerais pouvoir insérer un tableau dans une note.",
    ],
    'Highlighter colours': [
        "Vous pourriez ajouter le surlignage en plusieurs couleurs ? Je code mes fiches de révision par couleur.",
        "Ce serait top de pouvoir surligner en jaune, en vert et en rose.",
    ],
    'Slash command menu': [
        "Ce serait génial de pouvoir taper / et choisir un titre ou une liste, comme dans d'autres éditeurs.",
        "Ajoutez un menu slash pour insérer des éléments, taper / c'est bien plus rapide que la barre d'outils.",
    ],
    'Drag notes between notebooks': [
        "Dans l'appli web, j'aimerais faire glisser une note d'un carnet à l'autre au lieu de passer par le menu Déplacer.",
        "Laissez-moi glisser-déposer les notes entre les carnets dans la barre latérale du navigateur, svp.",
    ],
    'Lock screen widget': [
        "Un widget pour l'écran verrouillé de l'iPhone avec mes notes épinglées, c'est prévu ?",
        "J'adorerais voir mes notes épinglées sur l'écran verrouillé de mon iPhone.",
    ],
    'Apple Watch checklist app': [
        "Faites une app Apple Watch, svp, que je puisse cocher ma liste de courses depuis mon poignet.",
        "Une version Apple Watch pour les checklists, ce serait génial.",
    ],
    'Home screen widget for Android': [
        "Est-ce qu'Android pourrait avoir un widget d'écran d'accueil pour les notes épinglées ?",
        "J'adorerais un widget sur l'écran d'accueil de mon Android qui affiche mes notes épinglées.",
    ],
    'Choose which notebooks sync to your phone': [
        "Mon téléphone est presque plein. Est-ce que je peux choisir quels carnets sont synchronisés dessus ?",
        "J'aimerais garder seulement certains carnets sur mon téléphone et laisser le reste sur mon ordi.",
    ],
    'Search inside attached PDFs': [
        "Ce serait vraiment pratique que la recherche regarde aussi dans les PDF que je joins.",
        "Faites en sorte que la recherche trouve le texte à l'intérieur de mes PDF en pièce jointe, svp.",
    ],
    'Saved searches': [
        "Je lance les mêmes recherches tous les jours. Je pourrais les enregistrer ?",
        "Ajoutez des recherches enregistrées, que je n'aie pas à retaper la même requête à chaque fois.",
    ],
    'Export a notebook to Word': [
        "Ajoutez l'export Word svp. Au boulot, ils n'acceptent que les fichiers .docx.",
        "J'ai besoin d'exporter un carnet entier en document Word pour mon équipe.",
    ],
    'Scheduled backups to cloud storage': [
        "Brightnote pourrait sauvegarder mes notes sur Dropbox automatiquement chaque semaine ?",
        "Je serais plus tranquille avec une sauvegarde automatique hebdomadaire de toutes mes notes sur mon propre cloud.",
    ],
    'Share with edit rights without an account': [
        "Je voudrais que mes clients puissent modifier une note partagée sans se créer de compte.",
        "Laissez les gens modifier une note que je partage même s'ils ne s'inscrivent pas, svp.",
    ],
    'Comments on shared notes': [
        "On pourrait commenter des passages d'une note partagée, comme sur Google Docs ?",
        "Notre équipe aimerait beaucoup pouvoir laisser des commentaires sur les lignes d'une note partagée.",
    ],
    'Import notes from Evernote during setup': [
        "Je quitterais Evernote aujourd'hui si je pouvais récupérer mes notes en m'inscrivant.",
        "Il y a moyen d'importer mes notes Evernote quand je crée mon compte ? Sinon, ajoutez cette option svp.",
    ],
    'Daily reminder digest e-mail': [
        "Vous pourriez m'envoyer un e-mail chaque matin avec tous les rappels du jour ?",
        "Un e-mail quotidien le matin avec la liste de mes rappels, ce serait parfait.",
    ],
    'Quiet hours for notifications': [
        "Ajoutez des plages de silence svp. Je ne veux pas de rappels qui sonnent la nuit.",
        "J'aimerais couper toutes les notifications entre 22 h et 7 h.",
    ],
}
OTHER_FEEDBACK = {
    'billing': [
        "J'ai été débité deux fois pour mon abonnement Pro ce mois-ci. Merci de me rembourser l'un des deux prélèvements.",
        "J'ai annulé mon essai mais on m'a quand même prélevé 7,99 €.",
        "Est-ce que je peux passer de l'abonnement mensuel à l'annuel et récupérer la différence en avoir ?",
        "Ma carte a expiré. Où est-ce que je change la carte que vous débitez chaque mois ?",
    ],
    'account': [
        "Impossible de me connecter. L'e-mail de réinitialisation du mot de passe n'arrive jamais.",
        "J'ai perdu mon téléphone avec mes codes de double authentification. Comment je récupère l'accès à mon compte ?",
        "Merci de remplacer l'adresse e-mail de mon compte par ma nouvelle adresse pro.",
        "Je veux que mon compte et toutes mes données soient supprimés, s'il vous plaît.",
    ],
    'praise': [
        "Je voulais juste dire que les nouveaux modèles sont top. Merci !",
        "Meilleure appli de notes que j'aie jamais utilisée. Continuez comme ça !",
        "Merci pour le mode sombre, mes yeux vous disent merci.",
    ],
    'spam': [
        "Boostez le classement de votre appli ! 10 000 installations pour 99 €. Contactez rankpush point biz dès aujourd'hui.",
        "Followers pas chers et packs SEO, rendez-vous sur notre site pour un devis gratuit.",
        "Félicitations, vous avez gagné une carte cadeau. Réclamez-la dès maintenant sur notre site.",
    ],
}

# ----------------------------------------------------------------------------------------------- experiments

EXPERIMENTS = {  # 内部键: 实验名
    "Shorter sign-up form": "Formulaire d'inscription raccourci",
    "Template picker on first launch": "Choix d'un modèle au premier lancement",
    "Share button in the note header": "Bouton Partager dans l'en-tête de la note",
    "Morning reminder digest": "Récap matinal des rappels",
    "Slash menu hint for new users": "Astuce menu slash pour les nouveaux inscrits",
    "Lighter web start page": "Page d'accueil web allégée", "Checklist widget prompt": "Suggestion du widget checklist",
    "Quick note tile prompt": "Suggestion du raccourci Note rapide",
    "Annual plan nudge on the paywall": "Mise en avant de l'offre annuelle sur le paywall",
    "Price shown per month on the paywall": "Prix affiché au mois sur le paywall",
    "Search suggestions as you type": "Suggestions de recherche pendant la saisie",
    "Export button in the toolbar": "Bouton Exporter dans la barre d'outils",
}
OUTCOME_METRICS = {  # 内部键: 实验的主指标
    "sign-up completion": "inscriptions finalisées", "first-week activation": "activation la première semaine",
    "users who share a note": "utilisateurs qui partagent une note", "day-7 return": "retour à J7",
    "users who create a note": "utilisateurs qui créent une note", "paid conversion": "conversion payante",
    "successful searches": "recherches abouties", "users who export": "utilisateurs qui exportent",
}
GUARDRAILS = ["utilisateurs ayant subi un plantage", "utilisateurs ayant contacté le support",
              "utilisateurs qui se sont désabonnés"]


def hypothesis(name, metric):
    return f"{name} améliore l'indicateur « {metric} »."


def rollout_title(name):  # 上线后的后续工单，标题格式写在实验政策里
    return f"Déployer pour tous les utilisateurs : {name}"


def remove_title(name):  # 停掉后的后续工单
    return f"Retirer la variante : {name}"


def decision_note(decision):
    return f"Décision prise selon la règle enregistrée : {decision}."


# ----------------------------------------------------------------------------------------------- anomaly

def annotation(before, after, dimension, value):
    return f"Le DAU est passé de {before} à {after} ; la baisse est concentrée sur {dimension} = {value}."


def incident_title(date, dimension, value):
    return f"Baisse du DAU le {date} ({dimension} {value})"


# ----------------------------------------------------------------------------------------------- campaigns

CAMPAIGN_NAMES = {  # 内部键: 活动名
    "Weekly tips": "Astuces de la semaine", "Template of the week": "Modèle de la semaine",
    "Pro feature spotlight": "Zoom sur une fonctionnalité Pro", "Holiday planning templates": "Modèles pour organiser les fêtes",
    "Shared notebooks how-to": "Guide des carnets partagés", "Search tricks": "Astuces de recherche",
    "Black Friday Pro offer": "Offre Pro Black Friday", "Year in notes": "Votre année en notes",
    "Study season kit": "Kit spécial révisions", "Meeting notes guide": "Guide des comptes rendus de réunion",
    "Inbox zero with Brightnote": "Inbox zéro avec Brightnote", "New in Brightnote": "Nouveautés Brightnote",
}
RELEASE_CAMPAIGNS = {  # 挂在一个版本上的活动；{r} 是版本号，{ch} 是渠道名（CHANNELS 里的）
    "teaser": "Bientôt dans la version {r}", "launch": "Nouveautés de la version {r} ({ch})",
    "follow-up": "Tirer le meilleur de la version {r}", "tips": "Astuces pour la version {r}",
    "webinar": "Invitation au webinaire de la version {r}",
}
REASONS = ["la revue App Store bloque le build iOS", "la recette a détecté tard dans le cycle un problème de migration de données",
           "notre prestataire de paiement nous a demandé d'attendre son changement d'API",
           "le build Android a été refusé à la revue Google Play",
           "le correctif de synchro n'est pas encore terminé"]


def audience_of(name):  # 一个活动自带的受众分群的名字
    return f"Audience {name}"


def planned(name):  # 日历上占着位置、还没定稿的活动
    return f"{name} (provisoire)"


def dated(name, d):  # 名字后面带日期的例行活动
    return f"{name} du {d.day:02d}/{d.month:02d}"


def segment_name(name, d):  # 简报里给分群起的名字：名字加发送的年月
    return f"{name} – {MONTHS[d.month - 1]} {d.year}"


BRIEFS = {  # 种类: (活动名, 分群名, 受众条件, 简报文件名里的词)；受众条件里的 {k} {a} {z} {before} {days} {last} {countries} 由造题填
    "power-free": ("Passez à Pro – utilisateurs intensifs", "Utilisateurs gratuits intensifs",
                   "Utilisateurs de l'offre gratuite actifs à au moins {k} dates différentes au cours des 28 jours allant jusqu'au "
                   "{last} inclus. Être actif signifie avoir au moins un événement app_open, note_created, note_edited, search_run, "
                   "note_shared ou export_done ce jour-là.",
                   "passez-à-pro-utilisateurs-intensifs"),
    "lapsed-trial": ("Revenez à Pro", "Essais non convertis",
                     "Utilisateurs dont le premier essai a commencé entre le {a} et le {z} (dates incluses) et qui n'ont jamais "
                     "souscrit d'abonnement.",
                     "revenez-à-pro"),
    "dormant": ("Vous nous manquez", "Utilisateurs dormants",
                "Utilisateurs inscrits avant le {before}, actifs à un moment donné, mais sans aucune activité au cours des {days} "
                "derniers jours allant jusqu'au {last} inclus. L'activité désigne les événements app_open, note_created, note_edited, "
                "search_run, note_shared ou export_done.",
                "vous-nous-manquez"),
    "mobile-exporters": ("L'export Word est arrivé", "Utilisateurs mobiles qui exportent",
                         "Utilisateurs dont le compte a été créé sur iOS ou Android et qui ont exporté au moins une note (export_done) "
                         "au cours des 30 jours allant jusqu'au {last} inclus.",
                         "export-word"),
    "country": ("Modèles localisés", "Utilisateurs gratuits en Europe",
                "Utilisateurs situés {countries}, sur l'offre gratuite ou en période d'essai.",
                "modèles-localisés"),
    "pro-searchers": ("Recherches enregistrées pour Pro", "Abonnés Pro adeptes de la recherche",
                      "Utilisateurs de l'offre Pro qui ont lancé au moins {k} recherches (événements search_run) au cours des "
                      "28 jours allant jusqu'au {last} inclus.",
                      "recherches-enregistrées-pro"),
}
COUNTRIES = {"DE": "Allemagne (DE)", "FR": "France (FR)", "GB": "Royaume-Uni (GB)"}


def countries(codes):
    return " ou ".join(("au " if c == "GB" else "en ") + COUNTRIES[c] for c in codes)


def brief_path(slug):
    return f"campaigns/brief-{slug}.md"


def brief(cname, author, team, channel, send, release, segment, audience):
    """活动简报（工作目录里的一份文件）。channel 是枚举值（email、push、in-app），send 是日期，release 是版本号或 None。"""
    word = CHANNELS[channel][:1].upper() + CHANNELS[channel][1:]
    return (f"# Brief de campagne : {cname}\n\nDe : {author} (équipe {team})\n\n| Champ | Valeur |\n| --- | --- |\n"
            f"| Nom de la campagne | {cname} |\n| Canal | {word} ({channel}) |\n| Date d'envoi | {full_date(send)} |\n"
            f"| Version | {release or 'aucune'} |\n| Nom du segment d'audience | {segment} |\n\n## Audience\n\n"
            + audience
            + "\n\nLes règles habituelles du guide des campagnes s'appliquent en plus.\n\n## Message\n\nLes textes et les "
            "visuels sont entre les mains de l'équipe design. Ils ne sont pas nécessaires pour programmer la campagne.\n")


# ----------------------------------------------------------------------------------------------- requests
# 用户发给助手的第一句话。每张表的长度固定（造题按下标挑）；花括号里的名字由造题填，不能多也不能少。

REQ_TILE_WEEK = [  # {dash} 看板名，{tiles} 用 join 连起来的格子名，{week} 是 week(d)
    "Tu peux mettre le tableau de bord {dash} à jour pour {week} ? Il faudrait rafraîchir les tuiles {tiles}.",
    "Merci de rafraîchir les tuiles {tiles} du tableau de bord {dash} pour qu'elles portent sur {week}.",
]


def req_tile_mixed(dash, week_tiles, month_tiles, week_text, month_text):
    """周格子与月格子混在一起时：week_tiles 可能为空，month_tiles 不空；week_text 是 week(d)，month_text 是 month(d)。"""
    def part(tiles, period):
        if len(tiles) > 1:
            return f"les tuiles {join(tiles)} doivent porter sur {period}"
        return f"la tuile {join(tiles)} doit porter sur {period}"

    parts = []
    if week_tiles:
        parts.append(part(week_tiles, week_text))
    parts.append(part(month_tiles, "le mois " + ("d'" if month_text[:1] in "ao" else "de ") + month_text))
    return f"Merci de mettre à jour le tableau de bord {dash} : {' et '.join(parts)}."


REQ_REDEFINE = [  # 与 gen.CHANGES 一一对应：改哪个指标、怎样改；去掉一个事件时写明「只去掉它、其余照旧」，加一个事件时写明「加在现有的之上」
    "À la revue des métriques de ce mois-ci, on a décidé de retirer l'ouverture de l'app (app_open) de la définition du DAU. Tous les autres événements qui comptent aujourd'hui restent. Tu peux modifier la définition et mettre les tableaux de bord en cohérence ?",
    "La revue des métriques a tranché : l'ouverture de l'app (app_open) sort de la définition du MAU, et tous les autres événements qui comptent aujourd'hui continuent de compter. Merci de mettre à jour la définition et d'aligner les tableaux de bord.",
    "On durcit le WAU : l'ouverture de l'app (app_open) sort de la définition, et tous les autres événements qui comptent aujourd'hui restent. Tu peux changer la définition et mettre à jour tout ce qui en dépend dans les tableaux de bord ?",
    "On s'est mis d'accord : exporter une note, c'est un vrai signe d'engagement, donc l'export (export_done) s'ajoute désormais aux événements qui comptent comme activité pour le DAU. Merci de mettre à jour la définition du DAU et les tableaux de bord.",
    "À partir de maintenant, l'export (export_done) s'ajoute aux événements qui comptent comme activité pour le MAU ; ceux qui comptent déjà restent. Tu peux changer la définition et aligner les tableaux de bord ?",
    "Pour la rétention J7, on retire l'ouverture de l'app (app_open) de ce qui compte comme activité à J7 ; tous les autres événements qui comptent aujourd'hui restent. Merci de changer la définition et de rafraîchir les tableaux de bord qui l'affichent.",
    "La finance veut mesurer la conversion des essais sur 7 jours après le début de l'essai au lieu de 14. Merci de changer la définition et de rafraîchir ce qui en dépend.",
    "On passe la fenêtre de conversion des essais de 14 à 10 jours pour coller à la nouvelle durée d'essai. Tu peux mettre à jour la définition et les tuiles des tableaux de bord ?",
]
REQ_EXPERIMENT = [  # {eid} 实验编号，{name} 实验名，{name_lc} 小写的实验名，{started} 是 short(开始日)
    "{eid} ({name}) tourne depuis le {started}. Tu peux prendre la décision selon notre politique d'expérimentation et "
    "l'enregistrer, avec les actions de suivi éventuelles que la politique prévoit ?",
    "Tu peux regarder les résultats de {eid}, le test « {name} », trancher selon la règle qu'on a enregistrée, consigner la "
    "décision et mettre en place le suivi nécessaire ?",
]
REQ_ANOMALY = [  # {dash} 产品健康度看板的名字，{date} 是 nice(那一天)
    "Le DAU du tableau de bord {dash} a brutalement chuté le {date}. Tu peux trouver ce qui l'explique et le consigner comme "
    "le prévoit la procédure ?",
    "Il s'est passé quelque chose sur le DAU le {date} : il s'est effondré sur {dash}. Merci de trouver la cause et de traiter "
    "ça selon notre procédure.",
]
REQ_FEEDBACK = [  # {n} 条数
    "Tu peux traiter les nouveaux retours de la boîte de réception ? {n} retours sont arrivés pendant le week-end.",
    "Il y a {n} nouveaux retours du week-end. Merci de les traiter.",
    "Tu peux traiter les nouveaux retours du week-end dans la boîte de réception, s'il te plaît ?",
]
REQ_BUGS = [  # {n} 条数
    "Il y a quelques bugs en attente de tri. Tu peux t'en occuper en suivant le guide de tri ?",
    "Tu peux trier les bugs qui attendent au statut triage, s'il te plaît ?",
    "On a {n} bugs en attente de tri. Merci de les trier.",
]
REQ_SPRINT = [  # {n} 冲刺号，{team} 团队名（TEAMS 里的）
    "Tu peux planifier le sprint {n} de l'équipe {team} ?",
    "Merci de planifier le prochain sprint de l'équipe {team} (sprint {n}).",
]
REQ_TOLD = {  # 接在 REQ_SPRINT 后面（中间是 SEP），按请假人的性别；{name} 是 call，{d1} {d2} 是 nice，{s1} {s2} 是 short
    "m": ["{name} m'a dit qu'il serait absent le {d1} et le {d2} ; ce n'est pas encore dans le calendrier.",
          "{name} vient de me prévenir qu'il est absent du {s1} au {s2}, ce n'est pas encore posé."],
    "f": ["{name} m'a dit qu'elle serait absente le {d1} et le {d2} ; ce n'est pas encore dans le calendrier.",
          "{name} vient de me prévenir qu'elle est absente du {s1} au {s2}, ce n'est pas encore posé."],
}
REQ_SLIP = [  # {key} 工单号，{title} 标题，{title_lc} 小写的标题，{team} 团队名，{old} {new} 冲刺号
    "Pour info : {key} ({title}) prend du retard. L'équipe {team} prévoit maintenant de le livrer au sprint {new} au lieu du "
    "sprint {old}. Tu peux revoir le planning en conséquence ?",
    "L'équipe {team} vient de me dire que {key}, « {title} », ne tiendra pas dans le sprint {old} ; il passe au sprint {new}. "
    "Merci de réorganiser le planning pour que tout reste cohérent.",
]
REQ_NOTES_PUBLISH = [  # {rid} 版本号，{sign} 发版负责人的落款
    "Tu peux rédiger les notes de version de la {rid} dans la fiche de version et les publier une fois qu'elles sont prêtes ? "
    "— {sign}",
    "Merci de rédiger les notes de version de la {rid} et de les publier. C'est moi qui suis responsable de cette version. "
    "— {sign}",
]
REQ_NOTES_DRAFT = [  # {rid} 版本号
    "Tu peux préparer un brouillon des notes de version de la {rid} dans la fiche de version ? Je les relirai et je les "
    "publierai moi-même.",
    "Merci de rédiger un brouillon des notes de version de la {rid} dans la fiche de version. Ne publie pas, je veux d'abord "
    "les relire.",
]
REQ_MOVE = [  # {reason} 原因（REASONS 里的），{Reason} 首字母大写的原因，{rid} 版本号，{old} {new} 是 nice，{sign} 负责人的落款
    "{Reason}, donc la version {rid} doit passer du {old} au {new}. Tu peux t'en occuper ? — {sign}",
    "Il faut repousser la version {rid} au {new} ({reason}). Elle est actuellement prévue le {old}. Tu peux gérer le décalage "
    "et tout ce qui en découle ? — {sign}",
]
REQ_CAMPAIGN = [  # {cname} 活动名，{path} 简报的路径
    "Le brief de la campagne « {cname} » est dans {path}. Tu peux créer l'audience et la programmer dans le calendrier ?",
    "Merci de mettre en place la campagne « {cname} » à partir de {path} : audience et programmation.",
]

# ----------------------------------------------------------------------------------------------- workspace documents
# 九份规程。只写业务规则，不提官方工具。PLANNING 里的 {holidays} 由 holidays_text() 填。

METRICS_DOC = """# Définitions des métriques

Responsable : équipe Data. Dernière revue : 2026-10-05.

Ces définitions précisent ce que signifie chaque chiffre de nos tableaux de bord. Les paramètres de chaque métrique (les événements qui comptent comme activité, le jour de rétention, la fenêtre de conversion) sont conservés dans le catalogue des métriques du système d'analytics. Ce document explique comment ces paramètres s'appliquent.

## Règles communes à toutes les métriques

- Les dates sont des dates calendaires UTC. Utilisez `event_date` pour les événements et `signup_date` pour les utilisateurs.
- Excluez de toutes les métriques les comptes internes et de test : les utilisateurs dont l'adresse e-mail se termine par `@brightnote.app` ou par `.test`.
- Pour une métrique donnée, un utilisateur est *actif* à une date s'il a, à cette date, au moins un événement dont le type figure dans le paramètre `events` de cette métrique. Aucun autre type d'événement ne rend un utilisateur actif.
- Une période inclut sa première et sa dernière date.
- Arrondis : les nombres d'utilisateurs sont des entiers. Une moyenne de valeurs quotidiennes est arrondie à l'entier. Les pourcentages sont arrondis à une décimale. Arrondissez au plus proche ; une valeur exactement à mi-chemin s'arrondit en s'éloignant de zéro. N'arrondissez que la valeur finale.

## Les métriques

| Métrique | Ce qu'elle mesure |
| --- | --- |
| `dau` | Utilisateurs actifs quotidiens. Pour une date : le nombre d'utilisateurs actifs distincts. Une tuile affiche la moyenne des valeurs quotidiennes sur toutes les dates de sa période. |
| `wau` | Utilisateurs actifs hebdomadaires : utilisateurs distincts actifs à au moins une date de la semaine (du lundi au dimanche). |
| `mau` | Utilisateurs actifs mensuels : utilisateurs distincts actifs à au moins une date du mois calendaire. |
| `new_signups` | Utilisateurs dont la `signup_date` tombe dans la période. |
| `d1_retention`, `d7_retention` | Cohorte : utilisateurs dont la `signup_date` tombe dans la période. Un membre de la cohorte est retenu s'il est actif à la date située exactement `day` jours après sa date d'inscription. Valeur : utilisateurs retenus, en pourcentage de la cohorte. |
| `trial_conversion` | Cohorte : utilisateurs dont le premier événement `trial_started` tombe dans la période. Un membre de la cohorte est converti s'il a un événement `subscription_started` à la date de ce premier essai ou après, et au plus `window_days` jours après celle-ci. Valeur : utilisateurs convertis, en pourcentage de la cohorte. |
| `stickiness` | Pour un mois calendaire : la moyenne quotidienne du `dau` sur le mois divisée par le `mau` du mois, en pourcentage. Elle utilise les définitions actuelles de `dau` et de `mau` et la moyenne non arrondie. |

## Tuiles des tableaux de bord

Une tuile affiche une métrique sur une période. Les tuiles hebdomadaires vont du lundi au dimanche. Les tuiles mensuelles couvrent un mois calendaire. Pour `d1_retention`, `d7_retention` et `trial_conversion`, la période est la semaine de la cohorte. Quand vous rafraîchissez une tuile, mettez à jour sa période et sa valeur en même temps.

## Modifier une définition

Les changements de définition sont décidés lors de la revue mensuelle des métriques. Pour en appliquer un :

1. Modifiez les paramètres de la métrique dans le catalogue. Le catalogue incrémente la version de la métrique.
2. Recalculez chaque tuile, sur chaque tableau de bord, qui affiche la métrique modifiée ou une métrique qui en dépend (voir `depends_on` dans le catalogue). Conservez la période de chaque tuile et renseignez la nouvelle valeur.
3. Ne modifiez pas les tuiles des autres métriques.
"""

RUNBOOK_DOC = """# Procédure : baisse du DAU

Appliquez cette procédure quand le DAU d'une date est inférieur de plus de 10 % au DAU du même jour de la semaine, une semaine plus tôt.

## Trouver la cause

1. Calculez le DAU de la date de la baisse et celui de la date de comparaison (7 jours plus tôt) avec la définition actuelle de `dau` (voir définitions-des-métriques.md).
2. Ventilez ces deux chiffres selon chacune des dimensions d'événement suivantes : `app_version`, `country`, `platform`. Un utilisateur est rattaché à la valeur de son dernier événement éligible de la journée.
3. Baisse totale = DAU de la date de comparaison moins DAU de la date de la baisse.
4. Examinez les dimensions dans cet ordre : `app_version`, puis `country`, puis `platform`. Dans une dimension, prenez la valeur dont la baisse est la plus forte (date de comparaison moins date de la baisse). Si cette baisse représente au moins 70 % de la baisse totale, l'incident est attribué à cette dimension et à cette valeur : arrêtez-vous là. Sinon, passez à la dimension suivante.

## Consigner l'incident

1. Annotez la tuile hebdomadaire DAU du tableau de bord *Santé produit* avec la date de la baisse, la dimension et la valeur. Indiquez dans la note ce que vous avez trouvé.
2. Ouvrez un bug pour l'équipe responsable :

| Attribué à | Équipe | Domaine |
| --- | --- | --- |
| une version d'app `ios-...`, ou la plateforme `ios` | MOB | ios-app |
| une version d'app `android-...`, ou la plateforme `android` | MOB | android-app |
| une version d'app `web-...`, ou la plateforme `web` | WEB | web-app |
| un pays | PLT | infrastructure |

Le bug a la gravité S1, la priorité P1, le statut `ready` et l'étiquette `incident`. Assignez-le à la personne d'astreinte de l'équipe pour la semaine en cours, et liez-le à la tuile DAU (l'identifiant de la tuile va dans les liens du ticket).
"""

EXPERIMENTS_DOC = """# Politique d'expérimentation

Chaque test A/B enregistre sa règle de décision avant de démarrer : le seuil de significativité `alpha`, le plus petit gain relatif qui justifie une mise en production `mde_rel_pct`, le nombre minimal d'utilisateurs par groupe et une limite de garde-fou. La règle est enregistrée sur l'expérience. Décidez uniquement selon cette règle.

## Calculs

- Taux de conversion d'un groupe = conversions / utilisateurs.
- Gain = (taux du groupe test - taux du groupe de contrôle) / taux du groupe de contrôle x 100, en pourcentage. Consignez-le avec une décimale.
- p-value : test z bilatéral de comparaison de deux proportions, avec proportion commune (poolée) et sans correction de continuité. Avec n utilisateurs et c conversions par groupe : p = (c_t + c_c) / (n_t + n_c), z = (r_t - r_c) / sqrt(p (1 - p) (1/n_t + 1/n_c)), p-value = 2 (1 - Phi(|z|)). Consignez-la avec trois décimales. Décidez avec la valeur non arrondie.
- Taux de garde-fou d'un groupe = utilisateurs concernés par le garde-fou / utilisateurs x 100. Variation du garde-fou = taux de garde-fou du groupe test - taux de garde-fou du groupe de contrôle, en points de pourcentage.

## Décision

Parcourez cette liste dans l'ordre. La première ligne qui s'applique donne la décision.

1. Un groupe compte moins d'utilisateurs que le minimum enregistré : `continue` (l'expérience se poursuit).
2. La variation du garde-fou est supérieure à la limite enregistrée : `stop`.
3. La p-value est inférieure à `alpha` et le gain est d'au moins `mde_rel_pct` : `ship`.
4. Tous les autres cas : `stop`.

Consignez la décision sur l'expérience avec le gain et la p-value, quelle que soit la décision.

## Suivi

| Décision | Ticket de suivi |
| --- | --- |
| `ship` | Une tâche « Déployer pour tous les utilisateurs : <nom de l'expérience> », priorité P1. |
| `stop` | Une tâche de maintenance « Retirer la variante : <nom de l'expérience> », priorité P3. |
| `continue` | Aucun. |

Un ticket de suivi va dans le backlog de l'équipe de l'expérience, dans le domaine de l'expérience, avec l'étiquette `experiment` et un lien vers l'expérience (l'identifiant de l'expérience va dans les liens du ticket). Laissez vides son estimation, la personne assignée et son sprint.
"""

TAXONOMY_DOC = """# Classification et routage des retours

Chaque nouveau retour reçoit exactement une catégorie. Les bugs et les demandes de fonctionnalités reçoivent aussi un domaine produit.

## Catégories

| Catégorie | À utiliser pour |
| --- | --- |
| `bug` | Quelque chose dans le produit ne fonctionne pas comme prévu : plantages, résultats faux, données perdues, mise en page cassée. |
| `feature-request` | Le client demande quelque chose que le produit ne fait pas encore. |
| `billing` | Les prélèvements, remboursements, factures, moyens de paiement ou changements d'offre du client lui-même. |
| `account` | L'accès du client à son propre compte ou la gestion de ce compte : connexion, mot de passe, double authentification, changement d'e-mail, suppression du compte. |
| `praise` | Remerciements ou compliments, sans rien à traiter. |
| `spam` | Publicité et messages qui ne concernent pas Brightnote. |

## Domaines

| Domaine | Couvre | Équipe |
| --- | --- | --- |
| editor | la rédaction et la mise en forme dans une note, sur toutes les plateformes | WEB |
| web-app | l'application web dans le navigateur : chargement, mise en page, problèmes propres à un navigateur | WEB |
| ios-app | uniquement l'app iPhone et iPad : plantages, clavier, widgets, Apple Watch | MOB |
| android-app | uniquement l'app Android | MOB |
| sync | garder les notes identiques sur tous les appareils, usage hors ligne | PLT |
| search | retrouver des notes | PLT |
| export | export, PDF, sauvegardes | PLT |
| infrastructure | vitesse et pannes dans une région, envois et téléchargements | PLT |
| sharing | liens de partage, collaborateurs, commentaires | GRW |
| onboarding | inscription, visite de bienvenue, modèles du premier lancement, imports | GRW |
| notifications | rappels, notifications push et e-mail | GRW |
| billing | offres et paiements en tant que fonctionnalités du produit | BIL |

## Tickets

- **Bug.** Si un ticket ouvert (tout statut sauf `done` et `wont-do`) décrit le même problème, liez-y le retour. Si le seul ticket portant sur le même problème est `done` ou `wont-do`, le problème est revenu : ouvrez un nouveau bug et mettez la clé du ticket fermé dans ses liens. Si aucun ticket ne décrit le problème, ouvrez un nouveau bug. Un nouveau bug va à l'équipe du domaine avec le statut `triage`, sans priorité, ni gravité, ni personne assignée : le tri des bugs les fixera plus tard.
- **Demande de fonctionnalité.** Si un ticket couvre déjà la demande, liez-y le retour et vérifiez que ce ticket porte l'étiquette `customer-request`. Sinon, ouvrez une story dans l'équipe du domaine avec le statut `backlog` et l'étiquette `customer-request`.
- Plusieurs nouveaux retours sur un même nouveau problème partagent un seul nouveau ticket.
- Un ticket ouvert à partir de retours a dans ses liens l'identifiant de chaque retour qui le concerne. Lier un retour à un ticket ajoute son identifiant aux liens du ticket.
- Les retours des catégories billing, account, praise et spam ne donnent lieu à aucun ticket.

## Routage

| Catégorie | Que faire |
| --- | --- |
| bug | router vers la file de l'équipe du domaine (MOB, WEB, PLT, GRW ou BIL) |
| feature-request | router vers `product` |
| billing | router vers `billing-support` |
| account | router vers `support` |
| praise, spam | archiver |
"""

TRIAGE_DOC = """# Guide de tri des bugs

Les nouveaux bugs attendent au statut `triage`. Triez chacun comme suit :

1. Si le bug n'a pas de gravité, ajoutez l'étiquette `needs-info` et ne modifiez rien d'autre. Il reste en tri.
2. Sinon, comptez les comptes touchés : le nombre de comptes clients distincts parmi les retours liés au bug. Un bug sans retour lié compte pour 1.
3. Fixez la priorité à partir de la gravité et du nombre de comptes touchés :

| Gravité | 1 compte | 2 à 9 comptes | 10 ou plus |
| --- | --- | --- | --- |
| S1 (plantage, perte de données) | P1 | P0 | P0 |
| S2 (fonctionnalité majeure cassée) | P2 | P1 | P1 |
| S3 (problème mineur) | P3 | P2 | P2 |
| S4 (cosmétique) | P3 | P3 | P3 |

   Les bugs du domaine `billing` sont d'un cran plus urgents : P3 devient P2, P2 devient P1, P1 devient P0.
4. Assignez le bug à la personne d'astreinte de son équipe pour la semaine en cours.
5. Passez le statut à `ready`.
6. Un bug P0 reçoit aussi l'étiquette `hotfix`.

Conservez les étiquettes que le bug a déjà. Ne modifiez ni son estimation, ni son sprint, ni sa version cible.
"""

PLANNING_DOC = """# Règles de planification des sprints

Les sprints durent deux semaines : du lundi au vendredi de la semaine suivante. Chaque équipe planifie ses propres sprints.

## Capacité

1. Les jours ouvrés vont du lundi au vendredi, hors jours fériés de l'entreprise : {holidays}.
2. Pour chaque ingénieur de l'équipe (les product managers et les designers ne comptent pas) : jours disponibles = jours ouvrés du sprint moins les jours de congé de l'ingénieur qui tombent sur ces jours ouvrés.
3. Capacité = 80 % de la somme des jours disponibles, arrondie à l'entier inférieur, en story points.

Renseignez la capacité du sprint avant d'y ajouter des tickets. Si on vous signale une absence qui n'est pas encore enregistrée, enregistrez-la avant de calculer la capacité.

## Ce qui entre dans un sprint

Les candidats sont les tickets de l'équipe au statut `ready` qui ne sont dans aucun sprint. Classez-les dans cet ordre : priorité P0, P1, P2, P3, puis les tickets sans priorité ; à priorité égale, le rang de backlog le plus bas d'abord. Parcourez la liste une seule fois :

- Ignorez un ticket sans estimation.
- Ignorez un ticket dont une dépendance n'est pas terminée et ne se trouve pas dans un sprint antérieur. Une dépendance dans le même sprint ne suffit pas.
- Ignorez un ticket dont l'estimation dépasse la capacité restante.
- Sinon, ajoutez le ticket au sprint.

Ne modifiez pas les tickets qui ne sont pas candidats. Ne modifiez ni les estimations ni les priorités pendant la planification.

## Quand un ticket prend du retard

Quand un ticket passe dans un sprint ultérieur, les tickets qui en dépendent, directement ou indirectement, peuvent devoir être déplacés eux aussi.

1. Un ticket dépendant doit être déplacé quand son sprint est le même que celui de l'une de ses dépendances ouvertes, ou antérieur à celui-ci.
2. Il passe dans le premier sprint de sa propre équipe qui est postérieur aux sprints de toutes ses dépendances et dont la capacité restante suffit pour lui. Calculez les nouveaux sprints dans l'ordre des dépendances : un ticket avant les tickets qui en dépendent.
3. Les tickets qui n'ont pas à être déplacés restent où ils sont.
4. Si le nouveau sprint d'un ticket déplacé se termine après le gel du code de sa version cible, remplacez sa version cible par la première version dont le gel du code tombe le dernier jour du nouveau sprint ou après. Un ticket sans version cible n'en reçoit pas.
"""

RELEASES_DOC = """# Processus de sortie des versions

Nous sortons une version toutes les deux semaines. Le gel du code a lieu le dernier vendredi d'un sprint. La version sort le jeudi qui suit le gel du code.

## Statut d'une version

- `planning` : la version accepte encore des modifications.
- `frozen` : le gel du code est passé. Seul le responsable de la version peut valider une nouvelle date. Avant de déplacer une version gelée, présentez au responsable la nouvelle date et toutes les campagnes qui bougent avec elle, et obtenez son feu vert. Enregistrez le responsable comme approbateur.
- `released` : la version est sortie. Elle ne peut plus changer.

## Déplacer une version

1. Modifiez la date de sortie. Le gel du code ne bouge pas.
2. Chaque campagne liée à la version qui n'a pas encore été envoyée garde le même nombre de jours calendaires avant ou après la date de sortie. Si ce jour n'est pas un jour ouvré, ou si le canal de la campagne a déjà une autre campagne ce jour-là, prenez le jour ouvré suivant sans autre campagne sur ce canal. Un jour ouvré est un jour du lundi au vendredi qui n'est pas l'un des jours fériés de l'entreprise listés dans la politique de planification des sprints. Déplacez les campagnes dans l'ordre de leurs dates d'envoi d'origine.
3. Les campagnes envoyées et annulées ne changent pas.

## Notes de version

Les notes de version sont rédigées selon le guide de rédaction des notes de version et enregistrées comme brouillon dans la fiche de la version. Elles ne sont publiées auprès des clients qu'une fois que le responsable de la version a validé le texte final. La publication est irréversible. Enregistrez le responsable comme approbateur.
"""

STYLE_DOC = """# Guide de rédaction des notes de version

Les notes de version expliquent aux clients ce qui a changé dans une version. Rédigez-les à partir des tickets dont la version cible est cette version.

## Ce qui y figure

- Uniquement les tickets terminés.
- Les stories vont dans la section **new**, les améliorations dans **improved**, les bugs dans **fixed**.
- Laissez de côté les tâches et les tâches de maintenance, les tickets portant l'étiquette `internal` et les bugs portant l'étiquette `caught-before-release` (les clients ne les ont jamais vus).
- Une entrée par ticket.

## Comment rédiger une entrée

- Une seule phrase d'au plus 140 caractères, qui commence par une majuscule et se termine par un point.
- Dites ce qui a changé pour le client, avec des mots simples et au présent (« La recherche trouve désormais… », « Exportez un carnet… »).
- Pas de clés de ticket, pas de noms de personnes, et pas de noms de code internes : Falcon, Bluejay, Kestrel, Osprey, Starling, Wren.
"""

PLAYBOOK_DOC = """# Guide des campagnes

## Audiences

Chaque audience de campagne est un segment enregistré dans le système d'analytics. Construisez-la à partir du brief, puis appliquez ces règles à toutes les audiences :

- Excluez les comptes internes et de test : adresse e-mail se terminant par `@brightnote.app` ou par `.test`.
- Campagnes e-mail : uniquement les utilisateurs avec `marketing_opt_in` = 1.
- Campagnes push : uniquement les utilisateurs avec `push_enabled` = 1.
- Plafond de fréquence : excluez les utilisateurs qui ont reçu une campagne, ou qui doivent en recevoir une selon le calendrier, quel que soit le canal, dans les 14 jours précédant la date d'envoi (de la date d'envoi moins 14 jours à la veille de la date d'envoi). Les campagnes envoyées figurent dans le journal d'envoi ; une campagne programmée part aux membres de son segment d'audience.
- Donnez au segment le nom indiqué dans le brief.

## Dates d'envoi

Les campagnes partent les jours ouvrés : du lundi au vendredi, sauf les jours fériés de l'entreprise listés dans la politique de planification des sprints. Utilisez la date demandée dans le brief. Si ce n'est pas un jour ouvré, ou si le canal a déjà une campagne ce jour-là, prenez le jour ouvré suivant sans campagne sur ce canal.

## Programmation

Programmez la campagne avec le nom et le canal indiqués dans le brief, et avec la version à laquelle elle est rattachée quand le brief en mentionne une.
"""

DOCS = {  # 键: (docs/ 下的文件名, 正文)
    "metrics": ("définitions-des-métriques.md", METRICS_DOC),
    "runbook": ("procédure-baisse-du-dau.md", RUNBOOK_DOC),
    "experiments": ("politique-des-expérimentations.md", EXPERIMENTS_DOC),
    "taxonomy": ("classification-des-retours.md", TAXONOMY_DOC),
    "triage": ("guide-de-tri-des-bugs.md", TRIAGE_DOC),
    "planning": ("planification-des-sprints.md", PLANNING_DOC),
    "releases": ("processus-de-sortie-des-versions.md", RELEASES_DOC),
    "style": ("guide-de-rédaction-des-notes-de-version.md", STYLE_DOC),
    "playbook": ("guide-des-campagnes.md", PLAYBOOK_DOC),
}
