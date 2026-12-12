# {{STORE}}: Returns Policy

All amounts are in US dollars.

## 1. Return requests

- **RET-1.1** A customer can ask to return delivered items within 30 days after delivery. Count the days from the delivery date (day 0) to the date of the request: a request on day 30 is in time, a request on day 31 is late. Items returned as defective or as the wrong item can be returned within 90 days, counted the same way.
- **RET-1.2** Final-sale items can be returned only as defective or as the wrong item.
- **RET-1.3** Opened items from the Bath & Body category can be returned only as defective.
- **RET-1.4** Authorize every line that meets these rules, with the quantity that the customer asks for. If no line meets them, reject the request with every reason code that applies: outside-window (RET-1.1), final-sale (RET-1.2), opened-hygiene (RET-1.3).
- **RET-1.5** We pay for the return label (store) when an authorized line has the reason defective, wrong-item or damaged-in-transit. Otherwise the customer pays for it (customer).

## 2. Receiving and inspection

- **RET-2.1** When a parcel arrives, receive the return and record the warehouse result of each line as its grade:

| Warehouse result | Grade |
| --- | --- |
| Like new | as-new |
| Opened | opened |
| Damaged | damaged |
| Defective | defective |
| Parts missing | missing-parts |

- **RET-2.2** Restock as-new and opened units to sellable stock, but write off opened Bath & Body units. Write off damaged, defective and missing-parts units.

## 3. Refunds

- **RET-3.1** The refund for a line is: line net amount × returned units ÷ units on the line × grade percentage, rounded to the cent (half a cent rounds up).
- **RET-3.2** Grade percentages: as-new 100%; opened 90% (a 10% restocking fee), or 100% if the return reason is defective or wrong-item; defective 100%; damaged 50%; missing-parts 50%.
- **RET-3.3** When the customer pays for the return label, take {{L}} off the refund, once per return.
- **RET-3.4** Shipping charges are not refunded.
- **RET-3.5** Refund to the original payment: first to the card or PayPal payment, up to what it can still take; the rest to the gift card.
- **RET-3.6** If the refund for one return is more than {{R}}, get the owner's OK before you issue it.
- **RET-3.7** Close the return after every unit is restocked or written off and the refund is issued.

## 4. Damage in transit

- **RET-4.1** Customers report damage in transit in a claim with photos. Our support team sets the damage level: cosmetic, functional or destroyed.
- **RET-4.2** Decline claims reported more than 7 days after delivery (declined). Count the days from the delivery date (day 0) to the date of the report: day 7 is in time, day 8 is late.
- **RET-4.3** Cosmetic: the customer keeps the item and gets 20% of what they paid for the damaged units (partial-refund).
- **RET-4.4** Functional or destroyed: send a free replacement of the damaged units if available stock covers all of them (replacement). If it does not, refund 100% of what they paid for them (refund). The customer does not send the item back.
- **RET-4.5** "What they paid" is line net amount × damaged units ÷ units on the line, rounded to the cent (half a cent rounds up). Refunds follow RET-3.5.
