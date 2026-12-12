# {{STORE}} — Politique promotionnelle

Tous les montants sont en euros, arrondis au centime le plus proche (un demi-centime s'arrondit au centime supérieur).

## 1. Types de promotions

| Type | Avantage |
| --- | --- |
| item-percent | Un pourcentage de remise sur chaque ligne éligible |
| item-fixed | Un montant fixe de remise par unité éligible |
| order-percent | Un pourcentage de remise sur la commande |
| order-fixed | Un montant fixe de remise sur la commande |

Les promotions automatiques s'appliquent d'elles-mêmes. Les codes promo ne s'appliquent que si le client saisit le code au paiement. Les produits en vente finale ne reçoivent jamais de remise et ne comptent pas pour un minimum d'achat.

## 2. Créer une promotion

- **PRO-2.1** Utilisez le code fourni par le demandeur.
- **PRO-2.2** Paramètres selon le type d'opération :

| Opération | Type | Exclusive | Priorité |
| --- | --- | --- | --- |
| Vente flash (2 jours ou moins) | item-percent | oui | 10 |
| Promotion saisonnière | item-percent ou item-fixed | non | 20 |
| Code promo | order-fixed ou order-percent | non | 30 |

- **PRO-2.3** Un pourcentage ne dépasse pas 40 %. Une promotion qui inclut le petit électroménager ne dépasse pas 15 %. Si la demande dépasse ces plafonds, appliquez le maximum et prévenez le demandeur.
- **PRO-2.4** Toute promotion en pourcentage (article ou commande) est plafonnée à {{CAP}} par commande. Les remises en montant fixe n'ont pas de plafond.
- **PRO-2.5** Un code promo est limité à une utilisation par client. Le minimum d'achat d'un code order-fixed vaut au moins 5 fois son montant ; si la demande indique moins ou rien, prenez 5 fois le montant. Les autres promotions prennent le minimum d'achat indiqué dans la demande, ou aucun.
- **PRO-2.6** Une promotion court de 00 h 00 le premier jour à 23 h 59 le dernier jour.
- **PRO-2.7** Une promotion article sur tout le catalogue (item-percent ou item-fixed sans limite de rayon ni de produit) doit être validée par la direction avant son activation. Les codes promo et les autres promotions commande n'en ont pas besoin.
- **PRO-2.8** Activez chaque promotion une fois paramétrée.

## 3. Cumul des promotions

- **PRO-3.1** Une commande bénéficie des promotions automatiques en cours à la date de commande et des codes promo saisis par le client et valables ce jour-là.
- **PRO-3.2** Promotions article : pour chaque ligne éligible, calculez la remise de chaque promotion article qui la couvre (item-percent : montant de la ligne × pourcentage ; item-fixed : montant × quantité, sans dépasser le montant de la ligne), arrondie au centime. Une ligne ne reçoit qu'une seule promotion article : celle qui donne la plus grande remise ; à égalité, celle dont le numéro de priorité est le plus petit.
- **PRO-3.3** Si les remises d'une même promotion dans une commande dépassent son plafond, elle donne son plafond.
- **PRO-3.4** Les promotions commande viennent après les promotions article. Le sous-total éligible correspond aux lignes éligibles moins leurs remises article. Une promotion commande ne s'applique que si le sous-total éligible atteint son minimum d'achat. Une seule promotion commande s'applique : celle qui donne la plus grande remise (à égalité, le plus petit numéro de priorité). order-percent : sous-total éligible × pourcentage, arrondi, puis plafonné ; order-fixed : son montant, sans dépasser le sous-total éligible.
- **PRO-3.5** Une promotion exclusive ne se cumule avec aucune autre. Quand une promotion exclusive s'applique, comparez (a) la promotion exclusive seule et (b) toutes les promotions non exclusives applicables ensemble selon PRO-3.2 à PRO-3.4. La commande reçoit l'option dont la remise totale est la plus grande ; à égalité, (b). Si plusieurs promotions exclusives s'appliquent, (a) est celle qui donne la plus grande remise.
- **PRO-3.6** La livraison standard est offerte quand le montant des articles après toutes les remises atteint {{F}} ; sinon elle coûte {{S}}. La livraison express coûte toujours {{E}}.
- **PRO-3.7** Total de la commande = montant des articles − remises + livraison.

## 4. Trop-perçus

- **PRO-4.1** Si une commande a été facturée plus que ce que donne PRO-3, remboursez la différence sur le paiement de la commande en ajustement de prix (price-adjustment), avec les codes des promotions qui donnent une remise selon PRO-3. Si elle a été facturée moins, ne faites rien.

## 5. Ajustements de prix sur demande

- **PRO-5.1** Un client qui en fait la demande dans les 14 jours suivant la date de commande (comptés de la date de commande, jour 0, au jour de la demande ; le jour 14 est encore dans les délais) récupère la différence entre ce qu'il a payé pour les articles et ce que coûteraient les mêmes articles le jour de sa demande : mêmes lignes et quantités aux prix actuels du catalogue, promotions automatiques en cours ce jour-là, et seulement les codes promo saisis sur la commande et toujours valables.
- **PRO-5.2** La livraison n'est pas recalculée.
- **PRO-5.3** Un seul ajustement par commande. Remboursez-le sur le paiement de la commande en ajustement de prix (price-adjustment), avec les codes des promotions qui donnent une remise le jour de la demande.
