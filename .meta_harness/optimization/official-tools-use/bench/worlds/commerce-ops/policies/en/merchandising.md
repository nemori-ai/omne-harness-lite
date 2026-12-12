# {{STORE}}: Merchandising Guide

This guide sets the rules for prices, restocking, discontinued items and shipping. All amounts are in US dollars.

## 1. Stock terms

- **On hand**: units in our stockroom.
- **Committed**: units in paid orders that have not shipped yet (status paid, awaiting stock or on hold).
- **Available**: on hand minus committed.
- **On order**: units on purchase orders that we sent to suppliers and that have not arrived.

## 2. Price revisions

- **MER-2.1** A price revision changes the price of every active product in the scope that the owner names (one or more categories, or the whole store) by the percentage that the owner gives. Archived products keep their price.
- **MER-2.2** A revision never changes price-locked products (prices set by a brand agreement) or final-sale products.
- **MER-2.3** Price ending: the new price is the lowest price ending in .99 that is not below the computed amount. Examples: $23.47 becomes $23.99; $24.00 becomes $24.99.
- **MER-2.4** Margin floor: a revised price must be at least 1.35 × the unit cost. If the price from MER-2.3 is lower, use the lowest price ending in .99 that is not below 1.35 × the unit cost. If that price is higher than the current price during a price cut, keep the current price.
- **MER-2.5** If a revision changes more than 10 products, or covers the whole store, send the owner the list of old and new prices and wait for the owner's OK before you apply it.

## 3. Restocking

- **MER-3.1** Each product has a reorder point and a target level in the stock system.
- **MER-3.2** A product needs restocking when available + on order is at or below its reorder point.
- **MER-3.3** Order quantity = target − (available + on order), rounded up to whole case packs.
- **MER-3.4** Never reorder discontinued or archived products.
- **MER-3.5** Send one purchase order per supplier, with all of that supplier's products that need restocking.
- **MER-3.6** If the order for a supplier is worth less than that supplier's minimum order value (quantity × unit cost), do not send it this time.

## 4. Discontinued items

- **MER-4.1** Suppliers announce discontinued items by their own item numbers. Find our product by its supplier item number. Ignore item numbers that we do not sell.
- **MER-4.2** Mark the product discontinued.
- **MER-4.3** If its available stock is zero or less, archive it.
- **MER-4.4** If it still has available stock, keep it on sale as final sale: mark it final sale and set its clearance price, which is the lowest price ending in .99 that is not below 70% of the current price. The clearance price is never below the unit cost: in that case use the lowest price ending in .99 that is not below the unit cost. MER-2.4 does not apply to clearance prices.
- **MER-4.5** Cancel the product's open lines on purchase orders.

## 5. Shipping orders

- **MER-5.1** Go through the orders that wait to ship (status paid or awaiting stock) by payment time, oldest first.
- **MER-5.2** Put an order on hold (on-hold) with the reason address-mismatch when its total is {{H}} or more and its shipping country is not its billing country. It does not ship, and its units stay free for the next orders.
- **MER-5.3** An order ships only complete, from the units on hand. If, after the orders before it, the units on hand do not cover every line, set the order to awaiting stock (awaiting-stock) and go on with the next order.
- **MER-5.4** Use the first row that matches:

| Condition | Carrier | Service |
| --- | --- | --- |
| The shipping country is not {{COUNTRY}} | courier | international |
| The customer chose express shipping | courier | express |
| The parcel weighs 2 kg or less | postal | standard |
| Any other order | courier | ground |

Parcel weight is the sum of item weight × quantity.
