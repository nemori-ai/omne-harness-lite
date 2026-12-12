# {{STORE}}: Promotion Policy

All amounts are in US dollars and are rounded to the cent (half a cent rounds up).

## 1. Kinds of promotions

| Kind | What it gives |
| --- | --- |
| item-percent | A percentage off each eligible line |
| item-fixed | A fixed amount off each eligible unit |
| order-percent | A percentage off the order |
| order-fixed | A fixed amount off the order |

Automatic promotions apply by themselves. Coupons apply only when the customer enters the code at checkout. Final-sale products never get a discount and do not count toward a minimum spend.

## 2. Setting up a promotion

- **PRO-2.1** Use the code that the requester gives.
- **PRO-2.2** Settings by type of campaign:

| Campaign | Kind | Exclusive | Priority |
| --- | --- | --- | --- |
| Flash sale (2 days or shorter) | item-percent | yes | 10 |
| Seasonal sale | item-percent or item-fixed | no | 20 |
| Coupon | order-fixed or order-percent | no | 30 |

- **PRO-2.3** A percentage is at most 40%. A promotion that includes small appliances is at most 15%. If the request asks for more, set the maximum and tell the requester.
- **PRO-2.4** Every percentage promotion (item or order) has a cap of {{CAP}} per order. Fixed-amount promotions have no cap.
- **PRO-2.5** A coupon can be used once per customer. The minimum spend of an order-fixed coupon is at least 5 × its amount; if the request gives less or nothing, use 5 × the amount. Other promotions use the minimum spend that the request gives, or none.
- **PRO-2.6** A promotion runs from 00:00 on its first day to 23:59 on its last day.
- **PRO-2.7** A store-wide item promotion (item-percent or item-fixed with no category or product limit) needs the owner's OK before you activate it. Coupons and other order promotions do not need it.
- **PRO-2.8** Activate each promotion after you set it up.

## 3. How promotions combine

- **PRO-3.1** An order gets the automatic promotions that run on the order date, and the coupons that the customer entered and that run on that date.
- **PRO-3.2** Item promotions: for each eligible line, calculate the discount of each item promotion that covers it (item-percent: line amount × percentage; item-fixed: amount × quantity, not more than the line amount), rounded to the cent. A line gets one item promotion only: the one with the larger discount. If two give the same discount, the one with the lower priority number applies.
- **PRO-3.3** If the discounts of one promotion in an order add up to more than its cap, the promotion gives its cap.
- **PRO-3.4** Order promotions come after item promotions. The eligible subtotal is the eligible lines minus their item discounts. An order promotion applies only if the eligible subtotal is at least its minimum spend. Only one order promotion applies: the one with the larger discount (on a tie, the lower priority number). order-percent: eligible subtotal × percentage, rounded, then capped. order-fixed: its amount, not more than the eligible subtotal.
- **PRO-3.5** An exclusive promotion never combines with another promotion. When an exclusive promotion qualifies, compare (a) the exclusive promotion alone with (b) all the qualifying non-exclusive promotions together under PRO-3.2 to PRO-3.4. The order gets the option with the larger total discount; on a tie, (b). If more than one exclusive promotion qualifies, (a) is the one with the largest discount.
- **PRO-3.6** Standard shipping is free when the merchandise total after all discounts is {{F}} or more. Otherwise it costs {{S}}. Express shipping always costs {{E}}.
- **PRO-3.7** Order total = merchandise total − discounts + shipping.

## 4. Overcharges

- **PRO-4.1** If an order was charged more than PRO-3 gives, refund the difference to the order's payment as a price adjustment (price-adjustment), with the codes of the promotions that give a discount under PRO-3. If it was charged less, do nothing.

## 5. Price adjustments on request

- **PRO-5.1** A customer who asks within 14 days after the order date (count the days from the order date, day 0, to the day they ask; day 14 is still in time) gets back the difference between what they paid for the items and what the same items cost on the day they ask: the same lines and quantities at the current catalog prices, the automatic promotions that run that day, and only the coupons that they entered on the order and that still run.
- **PRO-5.2** Shipping is not recalculated.
- **PRO-5.3** One adjustment per order. Refund it to the order's payment as a price adjustment (price-adjustment), with the codes of the promotions that give a discount on the day of the request.
