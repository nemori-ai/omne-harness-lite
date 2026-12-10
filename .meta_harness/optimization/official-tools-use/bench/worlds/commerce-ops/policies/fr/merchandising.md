# {{STORE}} — Guide merchandising

Ce guide fixe les règles pour les prix, le réassort, les articles arrêtés et l'expédition. Tous les montants sont en euros.

## 1. Vocabulaire du stock

- **En stock** : unités présentes dans notre réserve.
- **Engagé** : unités des commandes payées pas encore expédiées (statut payée, en attente de stock ou en attente de vérification).
- **Disponible** : en stock moins engagé.
- **En commande** : unités commandées aux fournisseurs et pas encore reçues.

## 2. Révisions de prix

- **MER-2.1** Une révision applique le pourcentage donné par la direction au prix actuel de chaque produit actif du périmètre indiqué (un ou plusieurs rayons, ou tout le catalogue). Les produits archivés gardent leur prix.
- **MER-2.2** Une révision ne touche jamais aux produits à prix bloqué (prix fixé par un accord de marque) ni aux produits en vente finale.
- **MER-2.3** Terminaison : le nouveau prix est le plus petit prix se terminant par ,99 qui n'est pas inférieur au montant calculé. Exemples : 23,47 € devient 23,99 € ; 24,00 € devient 24,99 €.
- **MER-2.4** Plancher de marge : un prix révisé vaut au moins 1,35 × le coût unitaire. Si le prix obtenu selon MER-2.3 est plus bas, prenez le plus petit prix en ,99 qui n'est pas inférieur à 1,35 × le coût unitaire. Si, lors d'une baisse, ce prix dépasse le prix actuel, gardez le prix actuel.
- **MER-2.5** Si une révision modifie plus de 10 produits ou porte sur tout le catalogue, envoyez à la direction la liste des anciens et des nouveaux prix et attendez son accord avant de l'appliquer.

## 3. Réassort

- **MER-3.1** Chaque produit a un seuil de réapprovisionnement et un niveau cible dans le système de stock.
- **MER-3.2** Un produit est à réapprovisionner quand disponible + en commande est inférieur ou égal à son seuil.
- **MER-3.3** Quantité à commander = niveau cible − (disponible + en commande), arrondie au colis entier supérieur.
- **MER-3.4** Ne réapprovisionnez jamais un produit arrêté ou archivé.
- **MER-3.5** Un seul bon de commande par fournisseur, avec tous ses produits à réapprovisionner.
- **MER-3.6** Si la commande d'un fournisseur vaut moins que son minimum de commande (quantité × coût unitaire), ne l'envoyez pas cette fois-ci.

## 4. Articles arrêtés

- **MER-4.1** Les fournisseurs annoncent les arrêts avec leurs propres références. Retrouvez notre produit par sa référence fournisseur ; ignorez les références que nous ne vendons pas.
- **MER-4.2** Marquez le produit comme arrêté.
- **MER-4.3** Si son stock disponible est nul ou négatif, archivez-le.
- **MER-4.4** S'il reste du stock disponible, gardez-le en vente en vente finale : marquez-le vente finale et fixez son prix de déstockage, c'est-à-dire le plus petit prix en ,99 qui n'est pas inférieur à 70 % du prix actuel. Ce prix n'est jamais inférieur au coût unitaire : dans ce cas, prenez le plus petit prix en ,99 qui n'est pas inférieur au coût unitaire. MER-2.4 ne s'applique pas aux prix de déstockage.
- **MER-4.5** Annulez les lignes ouvertes du produit sur les bons de commande.

## 5. Expédition des commandes

- **MER-5.1** Traitez les commandes à expédier (statut payée ou en attente de stock) par date de paiement, de la plus ancienne à la plus récente.
- **MER-5.2** Mettez une commande en attente de vérification (on-hold) avec le motif address-mismatch si son total atteint {{H}} et que le pays de livraison diffère du pays de facturation. Elle n'est pas expédiée et ses unités restent disponibles pour les commandes suivantes.
- **MER-5.3** Une commande part uniquement complète, avec les unités en stock. Si, après les commandes précédentes, les unités en stock ne couvrent pas toutes ses lignes, passez-la en attente de stock (awaiting-stock) et continuez avec la suivante.
- **MER-5.4** Prenez la première ligne qui s'applique :

| Condition | Transporteur | Service |
| --- | --- | --- |
| Pays de livraison autre que {{COUNTRY}} | courier | international |
| Le client a choisi la livraison express | courier | express |
| Colis de 2 kg ou moins | postal | standard |
| Toute autre commande | courier | ground |

Poids du colis = somme des poids unitaires × quantités.
