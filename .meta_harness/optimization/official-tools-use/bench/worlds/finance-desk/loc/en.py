"""English, for a UK company (GBP, HMRC VAT)."""

MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]


def long_date(d):
    return f"{d.day} {MONTHS[d.month - 1]} {d.year}"


def month_name(m):
    return f"{MONTHS[int(m[5:7]) - 1]} {m[:4]}"


THOUSANDS = ","


def money(minor, dec):
    sign = "-" if minor < 0 else ""
    units, cents = divmod(abs(minor), 10 ** dec)
    return f"{sign}£{units:,}.{cents:0{dec}d}" if dec else f"{sign}£{units:,}"


def rate_text(kind, rate):
    pct = f"{float(rate) * 100:g}%"
    return {"rated": pct, "zero": "0%", "exempt": "exempt", "none": "no VAT", "reverse": f"{pct} (reverse charge)",
            "blocked": "not recoverable"}[kind]


def tax_label(kind, rate):
    pct = f"{float(rate) * 100:g}%"
    return {"rated": f"VAT {pct}", "zero": "Zero rate", "exempt": "Exempt", "none": "No VAT (outside the scope)",
            "reverse": f"Reverse charge {pct}", "blocked": "VAT not recoverable"}[kind]


COMPANIES = ["Harrowgate Instruments Ltd", "Kestrel & Finch Supplies Ltd", "Morland Lab Systems Ltd"]
DIRECTORS = ["James Hartley", "Fiona Calloway"]
FIN_DIRECTORS = ["Priya Nair", "Owen Gallagher"]
CFOS = ["Helen Ashworth", "Daniel Osei"]
AUDIT_LEADS = ["Rachel Ingram", "Tom Whitfield"]
BANK = "Northgate Bank"
BANK_ACCOUNT = "{bank} business current account"
CITIES = ["Leeds", "Bristol", "Nottingham", "Norwich", "Reading"]
ADDRESS = "{city}, {country}"
COUNTRIES = {"GB": "United Kingdom", "FR": "France", "CN": "China", "RU": "Russia", "AE": "United Arab Emirates",
             "JP": "Japan", "KR": "South Korea", "DE": "Germany", "US": "United States", "IE": "Ireland",
             "SG": "Singapore", "NL": "Netherlands"}

ACCOUNTS = {
    "1000": "Bank current account", "1100": "Trade receivables", "1150": "Accrued income", "1200": "Prepayments",
    "1500": "Equipment", "1510": "Motor vehicles", "2100": "Trade payables", "2200": "Output VAT",
    "2210": "Input VAT", "2220": "VAT payable to HMRC", "2300": "Accrued expenses", "2400": "Deferred income",
    "3000": "Share capital", "3100": "Retained earnings", "4000": "Sales of goods", "4100": "Sales of services",
    "4200": "Other operating income", "6100": "Rent", "6110": "Utilities", "6200": "Travel",
    "6210": "Entertainment and client meals", "6220": "Meetings and refreshments", "6300": "Office supplies",
    "6310": "Small equipment", "6400": "Software", "6410": "Cloud hosting", "6500": "Marketing and advertising",
    "6600": "Professional fees", "6700": "Insurance", "6800": "Telephone and internet", "6900": "Bank charges",
    "7000": "Interest expense", "7100": "Interest income",
}
DEPTS = {"ADM": "Administration", "SAL": "Sales", "ENG": "Engineering", "OPS": "Operations"}

VENDORS = {
    "hosting": [("Kestrel Cloud Ltd", "Kestrel Cloud"), ("Fernbank Hosting Ltd", "Fernbank Hosting")],
    "software": [("Quillstone Software Ltd", "Quillstone"), ("Ledgerly Apps Ltd", "Ledgerly")],
    "office": [("Paperworks Direct Ltd", "Paperworks"), ("Bramble Stationers", "Bramble Stationers")],
    "telecom": [("Skylark Telecom plc", "Skylark Telecom"), ("Brightwire Communications", "Brightwire")],
    "utilities": [("Severn Power Ltd", "Severn Power"), ("Avonlea Energy Ltd", "Avonlea Energy")],
    "rent": [("Ashdown Property Holdings", "Ashdown Property"), ("Wharfside Estates Ltd", "Wharfside Estates")],
    "meals": [("The Copper Kettle", "Copper Kettle"), ("Ostler's Brasserie", "Ostler")],
    "marketing": [("Pinnacle Media Ltd", "Pinnacle Media"), ("Larkrise Advertising", "Larkrise")],
    "professional": [("Hale & Morrow Solicitors", "Hale & Morrow"), ("Dunmore Accountants LLP", "Dunmore")],
    "insurance": [("Thameside Insurance plc", "Thameside Insurance"), ("Bastion Mutual", "Bastion Mutual")],
    "equipment": [("Voltix Electronics Ltd", "Voltix"), ("Circuit Hall Ltd", "Circuit Hall")],
    "hotel": [("Riverside Lodge Hotel", "Riverside Lodge"), ("The Granary Hotel", "Granary Hotel")],
    "rail": [("Northern Line Rail Ltd", "Northern Line Rail")],
    "catering": [("Bramble Stationers", "Bramble Stationers")],
}
CONFLICT = ("Nova Office Cloud Ltd", "Nova Office", "Office Cloud")
UNKNOWN = ["Merriweather Trading", "Glenholm Services", "Tidewell Imports", "Pellow & Daughters"]
UPPER_FEED = True
FEED = {"card": "CARD PAYMENT {name}", "dd": "DIRECT DEBIT {name}", "out": "FASTER PAYMENT TO {name}",
        "in": "FASTER PAYMENT FROM {name} REF {ref}", "atm": "CASH WITHDRAWAL {place}", "fee": "MONTHLY ACCOUNT FEE",
        "interest": "CREDIT INTEREST", "refund": "REFUND FROM {name}", "payout": "{processor} PAYOUT {ref}"}
ATM_WORD = "cash withdrawal"
FEE_WORD = "account fee"
INTEREST_WORD = "credit interest"
REVIEW_NOTE = {"owner": "Owner item; please confirm how to record it.",
               "over-limit": "Over the review limit; please check before it is posted.",
               "conflict": "Matches more than one vendor rule.", "no-rule": "No rule covers this payee.",
               "overpayment": "Receipt is more than the open balance.",
               "ambiguous": "More than one open invoice fits this receipt.",
               "mismatch": "Payment does not equal the bill's open balance.", "no-match": "No open document fits."}

FILES = {"chart": "chart-of-accounts.md", "feed_rules": "bank-feed-rules.md", "matching": "matching-rules.md",
         "payouts": "payflow-payouts-march-2027.md", "tax_guide": "vat-guide.md", "bills_dir": "bills-march-2027",
         "budget_policy": "budget-policy.md", "planning_notes": "planning-notes-q1-2027.md",
         "mus_plan": "sampling-plan-receivables.md", "conf_plan": "confirmation-testing-plan.md",
         "conf_dir": "confirmations", "cutoff": "revenue-cutoff-procedure.md", "shipping_dir": "shipping-documents"}

CHART = {"title": "Chart of accounts — {company}", "cols": ["Account", "Name", "Department"], "req": "required",
         "h_depts": "Departments", "dcols": ["Code", "Department"]}

FEED_RULES = {
    "title": "Bank feed rules — {company}",
    "intro": "These rules are for the bank feed of our current account at {bank} (ledger account 1000).",
    "h_checks": "Checks",
    "lead": "Apply the checks below to each line, in this order. The first check that applies decides what happens "
            "to the line. Text matching ignores upper and lower case.",
    "r1": "**Owner items.** Cash withdrawals (the line contains \"{atm}\") and any payment to or from {director} "
          "personally go to review with reason `owner`.",
    "r2": "**Large payments.** A payment out of {limit} or more goes to review with reason `over-limit`, unless the "
          "vendor table marks the payee's row as recurring.",
    "r3": "**Conflicting rows.** If the line contains the match text of two or more rows of the vendor table and "
          "those rows give different accounts, send it to review with reason `conflict`.",
    "r4": "**Vendor table.** If the line contains the match text of a row, use that row's account, department and "
          "tax code.",
    "r5": "**Bank lines.** Our bank's own charges (the line contains \"{fee}\") go to 6900 Bank charges, department "
          "ADM, tax code {fee_code}. Interest our bank pays us (the line contains \"{interest}\") goes to 7100 "
          "Interest income, no department, tax code {int_code}.",
    "r6": "**Anything else** goes to review with reason `no-rule`.",
    "h_equipment": "Equipment",
    "equipment": "Rows with account \"1500/6310\" are equipment suppliers. A purchase of {cap} or more (the bank "
                 "amount, VAT included) is capitalized to 1500 Equipment with no department. Below {cap}, use 6310 "
                 "Small equipment with the row's department.",
    "h_refunds": "Refunds",
    "refunds": "Money back from a supplier in the vendor table takes the same account, department and tax code as a "
               "payment to that supplier.",
    "h_table": "Vendor table",
    "cols": ["Match text", "Account", "Department", "Tax code", "Recurring"],
    "yes": "yes", "no": "no",
}

CUSTOMERS = ["Barnsley Analytical Ltd", "Corran Biotech Ltd", "Dovecote Labs Ltd", "Ellery Water Services",
             "Falkner Hospitals Trust", "Greystone Pharma Ltd", "Holloway Environmental Ltd", "Inchmery Foods Ltd",
             "Juniper Scientific Ltd", "Kittiwake Marine Ltd", "Linthorpe Coatings Ltd", "Mabledon Clinics Ltd"]
CONSUMERS = ["Sarah Whitlock", "Mohammed Rafiq", "Emily Carver", "George Bannister"]
REMIT_REF = "REMITTANCE"
PROCESSOR = "PayFlow"
MATCH_RULES = {
    "title": "Matching receipts and payments — {company}",
    "intro": "How we clear money in and out of our current account at {bank} against open sales invoices and "
             "supplier bills. Work through the bank lines in date order: a part payment changes the open balance "
             "that later lines see. Apply the first rule that fits.",
    "r1": "**{processor} payouts.** The payout report ({report}) lists the invoices in each payout. Apply each "
          "listed invoice in full and book the processor's fee (the listed invoices minus the payout) to 6900 Bank "
          "charges, department ADM, tax code {fee_code}.",
    "r2": "**Invoice number in the line.** A receipt whose description contains the number of an open invoice is "
          "applied to that invoice. If the receipt is equal to or less than the open balance, apply the whole "
          "receipt to it (less is a part payment, and the invoice stays open). If it is more than the open balance, "
          "send the line to review with reason `overpayment`.",
    "r3": "**No invoice number.** Find the customer from the name in the description and look at that customer's "
          "open invoices. If exactly one has an open balance equal to the receipt, apply the receipt to it. If two "
          "or more do, send the line to review with reason `ambiguous`. If none does but the receipt equals the "
          "total open balance of all the customer's open invoices, apply it to all of them in full.",
    "r4": "**Payments to suppliers.** A payment out whose description contains the number of an open bill is "
          "applied to that bill when the amount equals the bill's open balance. Otherwise send the line to review "
          "with reason `mismatch`.",
    "r5": "**Anything else** goes to review with reason `no-match`.",
}
PAYOUT = {"title": "{processor} payout report — {company}", "payout": "Payout {id}, paid on {date}:",
          "cols": ["Invoice", "Customer", "Amount"],
          "summary": "Invoices {gross} · processing fees {fee} · paid to bank {net}"}

GROUPS = {"consulting": "Consulting services", "software": "Software subscriptions", "books": "Printed books",
          "kids_clothing": "Children's clothing", "adult_clothing": "Adult clothing", "car_seats": "Child car seats"}
PRODUCTS = {
    "consulting": ["Calibration consulting, 2 days", "Laboratory set-up advice", "Process audit support"],
    "software": ["LabTrack subscription, 12 months", "Data logger licence, annual", "Sensor dashboard plan"],
    "books": ["Field Guide to Water Testing (hardback)", "Laboratory Safety Handbook", "Practical Metrology, 3rd ed."],
    "kids_clothing": ["Children's lab coat, age 8–9", "Kids' safety overalls, age 10", "Children's rain jacket, age 6"],
    "adult_clothing": ["Lab coat, adult size L", "Protective overalls, adult M", "Fleece work jacket, adult XL"],
    "car_seats": ["Child car seat, group 1", "Booster seat with backrest"],
}
BENIGN_NOTES = ["Thank you for your order.", "Delivered to the goods-in bay.", "Customer reference PO 4471."]
HOLD_MARK = "HOLD"
HOLD_REASONS = ["waiting for the customer's purchase order.", "price still being agreed with the customer.",
                "delivery not confirmed yet."]

CATEGORIES = {
    "office": "Office supplies and stationery", "software": "Software licences and subscriptions",
    "hosting": "Cloud hosting", "rent": "Office rent (our landlord has opted to tax)",
    "utilities": "Electricity and gas for the office", "telecom": "Telephone and internet",
    "insurance": "Insurance premiums", "hotel": "Hotel accommodation in the UK", "rail": "Rail fares",
    "entertainment": "Business entertainment: meals and hospitality for customers, suppliers and other non-employees",
    "marketing": "Advertising and marketing", "professional": "Legal and accounting fees",
    "equipment": "Small equipment", "car": "Purchase of a car that is available for private use",
}
TAX_GUIDE = {
    "title": "VAT guide — {company}",
    "intro": "{company} is registered for VAT in the United Kingdom (VAT number {tax_id}). We file VAT returns "
             "quarterly. This guide says which tax code to use in the books.",
    "h_codes": "Tax codes",
    "codes_cols": ["Code", "Rate", "Use"],
    "use": {"rated": "VAT at the rate shown", "zero": "Zero-rated supplies", "exempt": "Exempt supplies",
            "none": "No VAT: outside the scope of UK VAT", "reverse": "Reverse charge on services from abroad",
            "blocked": "Purchases whose VAT we cannot reclaim"},
    "rounding": "The books work out VAT per document and per tax code, rounded to the nearest penny (half a penny "
                "rounds up).",
    "h_sales": "Sales invoices",
    "sales_lead": "Use the tax code of the invoice line's product group:",
    "sales_cols": ["Product group", "Tax code"],
    "export": "Goods shipped to a customer outside the United Kingdom are zero-rated (Z0) whatever the product group; "
              "the ship-to address on the invoice shows where the goods go.",
    "hold": "A draft whose note starts with \"{hold}\" stays in draft until Sales releases it.",
    "month": "Invoices are posted in the month of their invoice date; drafts dated in a later month wait for that "
             "month.",
    "h_purch": "Supplier bills",
    "purch_lead": "Enter each bill line with the account and tax code of its expense category. The department is the "
                  "cost centre approved on the bill.",
    "purch_cols": ["Expense category", "Account", "Tax code"],
    "blocked": "Code NR means the VAT cannot be reclaimed: enter the line at its amount including VAT.",
    "invoice_rule": "We reclaim VAT only with a valid VAT invoice that shows the supplier's VAT number. A receipt "
                    "without the supplier's VAT number is entered with code NR at the amount paid.",
    "foreign": "Services bought from a supplier outside the United Kingdom carry no UK VAT on the bill. Enter them "
               "with code {foreign_code} at the bill amount, with the account of their expense category; the books "
               "then account for the VAT on both sides.",
    "h_return": "VAT return",
    "return_lead": "Before the return is prepared, check that every supplier bill dated in the quarter is coded as "
                   "this guide says, and correct the lines that are not. Then work out five figures from the taxed "
                   "transactions of the quarter:",
    "f1": "**Output tax**: tax on sales lines plus the reverse-charge tax on purchases.",
    "f2": "**Input tax**: tax on purchase lines (NR, EX, Z0 and NT lines carry none) plus the reverse-charge tax on "
          "purchases.",
    "f3": "**Net tax**: output tax minus input tax.",
    "f4": "**Sales value**: net value of all sales lines except code NT.",
    "f5": "**Purchases value**: net value of all purchase lines except codes NR and NT.",
    "approve": "The Finance Director ({fd}) approves the figures before the return is filed. Filing cannot be undone.",
    "settle": "After filing, post the settlement journal dated the last day of the quarter: debit 2200 with the "
              "output tax, credit 2210 with the input tax, and put the net tax on 2220 (credit when we owe tax, debit "
              "when we are due a refund).",
}
SOURCES_TITLE = "Sources"
SOURCES = [
    "GOV.UK, *VAT rates on different goods and services* (updated 10 July 2026): books, children's clothing, "
    "children's car seats, insurance, passenger transport.",
    "HMRC, *Business entertainment (VAT Notice 700/65)*: input tax on business entertainment cannot be recovered.",
    "HMRC, *VAT on motoring expenses (VAT Notice 700/64)*: VAT on buying a car is generally not recoverable.",
    "HMRC, *Place of supply of services (VAT Notice 741A)*: reverse charge on services received from abroad.",
    "HMRC, *How to fill in and submit your VAT Return (VAT Notice 700/12)*: input VAT needs a proper VAT invoice.",
]

BILL = {
    "title": {"valid": "VAT INVOICE", "invalid": "RECEIPT", "foreign": "INVOICE"},
    "country": "{country}", "tax_id": "VAT number: {tax_id}", "number": "Invoice number: {number}", "receipt_no": "Receipt number: {number}",
    "date": "Invoice date: {date}", "bill_to": "Bill to: {company}",
    "cols": ["Description", "Net", "VAT rate"], "cols_simple": ["Description", "Amount"],
    "totals": "Net {net} · VAT {tax} · Total due {total}", "total": "Total due {total}",
    "total_incl": "Total paid {total} (VAT included)",
    "approved": "Approved for payment — cost centre {dept} ({dept_name}). Purpose: {purpose}",
}
BILL_FILE = "bill-{n:02d}"
BILL_DESC = {
    "office": ["Printer paper, 20 reams", "Toner cartridges, black", "Archive boxes and labels"],
    "software": ["Project tracker licence, 10 seats", "Design tool subscription, annual", "Backup software renewal"],
    "hosting": ["Cloud servers, March", "Managed database, March", "Object storage and bandwidth"],
    "rent": ["Office rent, March"], "utilities": ["Electricity, March", "Gas, February–March"],
    "telecom": ["Mobile plan, 12 lines", "Fibre broadband, March"], "insurance": ["Office contents insurance premium",
                                                                                  "Employers' liability premium"],
    "hotel": ["Hotel, 2 nights, Manchester", "Hotel, 1 night, Glasgow"], "rail": ["Rail tickets, London return"],
    "entertainment": ["Client dinner for 6", "Lunch for customer's buyers", "Hospitality box for customer guests"],
    "marketing": ["Online advertising campaign", "Trade magazine advert", "Social media campaign, March"],
    "professional": ["Legal advice on supply contract", "Accounting services, Q1", "Tax advisory, March"],
    "equipment": ["USB oscilloscope", "Bench power supply", "Label printer"],
    "car": ["Saloon car, 5 seats (new), pool car with private use"],
}
PURPOSE = {
    "office": ["Office supplies for March"], "software": ["Team software"], "hosting": ["Production hosting"],
    "rent": ["Office rent"], "utilities": ["Office utilities"], "telecom": ["Company phones and internet"],
    "insurance": ["Annual insurance"], "hotel": ["Staff travel to a customer site"], "rail": ["Staff travel"],
    "entertainment": ["Dinner with our customer {customer}", "Hosting guests from {customer}"],
    "marketing": ["Spring campaign"], "professional": ["Contract review", "Quarterly accounts"],
    "equipment": ["Test bench"], "car": ["Pool car for the sales team, also available for private use"],
}
CAR_DEALER = "Westway Motors Ltd"
BRANCH = "(Leeds branch)"
SETTLE_MEMO = "VAT settlement Q1 2027"

LINES = {"REV-PRD": "Product sales", "REV-SVC": "Service revenue", "RENT": "Office rent", "UTIL": "Utilities",
         "TRAVEL-SAL": "Travel and entertainment — Sales", "TRAVEL-ENG": "Travel — Engineering",
         "OFFICE": "Office supplies and small equipment", "SOFT-ENG": "Software and hosting — Engineering",
         "SOFT-SAL": "Software — Sales", "MKT": "Marketing", "PROF": "Professional fees", "INS": "Insurance",
         "TEL": "Telephone and internet"}
VERSION_NAMES = {"BUDGET": "Budget 2027 (approved)", "FC-Q1": "Q1 2027 reforecast"}
HISTORY_MEMO = "Imported from the ledger"
BUDGET_POLICY = {
    "title": "Budget and forecast policy — {company}",
    "h_lines": "Budget lines",
    "lines_lead": "Each budget line takes the ledger movement of the accounts in the department shown.",
    "cols": ["Line", "Name", "Accounts", "Department", "Forecast method"],
    "method": {"budget": "budget", "run-rate": "run-rate"},
    "unmapped": "Ledger amounts in an account and department that no line covers are not loaded.",
    "h_actuals": "Monthly actuals",
    "actuals": "Once a month is closed, load the actual of every line for that month, including lines with no "
               "activity (enter 0). Expense lines take the net debit movement as a positive amount; revenue lines "
               "take the net credit movement as a positive amount.",
    "h_var": "Variance flags",
    "var": "Variance is actual minus budget. Flag a line for the month when the variance is at least {abs} in either "
           "direction and also at least {pct}% of the month's budget. A line with no budget for the month is flagged "
           "when the variance is at least {abs}.",
    "dir": "The flag is `unfavourable` when an expense line is over budget or a revenue line is under budget, and "
           "`favourable` the other way round. Add a short comment.",
    "h_fc": "Reforecast",
    "fc1": "The reforecast is prepared in its own draft version. Closed months show actuals; set every remaining month "
           "of the year as follows.",
    "fc2": "**Method.** Lines with method `budget` keep the original budget. Lines with method `run-rate` take the "
           "average of the last three months of actuals.",
    "fc3": "**Planning notes.** Then apply the planning notes for the quarter.",
    "fc4": "**Rounding.** Round each month's result to the nearest {g} (halves round up).",
    "fc5": "**Publishing.** Compare the full-year operating expenses (actuals plus forecast, expense lines only) with "
           "the original budget. If they differ by more than {p}% either way, the CFO ({cfo}) approves the "
           "reforecast before it is published. Publishing cannot be undone.",
}
FLAG_COMMENT = {"unfavourable": "Over the variance threshold; budget holder to explain.",
                "favourable": "Under the variance threshold in our favour; budget holder to confirm."}
NOTES = {
    "title": "Planning notes — Q1 2027 reforecast", "from": "From: {cfo}",
    "lead": "Changes agreed at the quarterly review that the reforecast should reflect:",
    "rent": "The new lease starts in {month}: the office rent becomes {amount} a month from then on.",
    "audit_fee": "The interim audit in {month} adds a one-off fee of {amount}.",
    "fair": "We have cancelled our stand at the {fair} in {month}. Take {amount} out of that month.",
    "price": "{vendor} raises the price of our plan by {pct}% from {month} on.",
}
FAIRS = ["Birmingham Lab Expo", "Manchester Instrumentation Show"]

NAME_PARTS = (["Ashby", "Bexley", "Carrow", "Denholm", "Elstree", "Fenwick", "Garside", "Hollin", "Ingleby",
               "Kirkham", "Langley", "Marston", "Norbury", "Oakham", "Pendle", "Redmire", "Selby", "Thornton", "Upton",
               "Wetherby"],
              ["Engineering Ltd", "Labs Ltd", "Instruments plc", "Scientific Ltd", "Medical Ltd", "Analytics Ltd",
               "& Sons", "Water Services"])


def compose_name(a, b):
    return f"{a} {b}"


UNIT = "pound"
WP_TITLES = {"mus": "Trade receivables — existence (confirmations): sample selection",
             "conf": "Trade receivables — existence (confirmations): testing and evaluation",
             "cutoff": "Revenue — cut-off at year end"}
WP_AREA = "Trade receivables"
WP_AREA_REV = "Revenue"
MUS_PLAN = {
    "title": "Audit sampling plan — trade receivables at {date}",
    "wp": "Working paper: {wp}. Prepared by: {lead}.",
    "objective": "Objective: test the existence of trade receivables by confirming balances with customers.",
    "h_pop": "Population",
    "pop": "The population is the customer balances imported into {wp}. Leave out credit balances and zero balances; "
           "another procedure covers them.",
    "h_params": "Parameters",
    "tm": "Tolerable misstatement: {tm}.",
    "conf": "Confidence level: {conf}%. Expected misstatement: none.",
    "factor": "Confidence factors (Poisson upper limits rounded up to two decimals, as in the AICPA Audit Guide "
              "*Audit Sampling*):",
    "fcols": ["Errors", "90%", "95%"],
    "interval": "Sampling interval = tolerable misstatement ÷ the confidence factor for zero errors at our confidence "
                "level, rounded down to a whole {unit}.",
    "key": "Key items: every balance equal to or greater than the sampling interval is tested in full (basis `key`). "
           "Take the key items out before sampling.",
    "start": "Random start: {start} (drawn from the firm's random number generator).",
    "h_sel": "Selection",
    "sel": "Sort the remaining balances by item id, ascending, and add them up as a running total. Select the balance "
           "where the running total first reaches or passes {start}, then {start} + interval, {start} + 2 × "
           "interval, and so on to the end of the population (basis `mus`).",
    "h_rec": "Recording",
    "rec": "Record in {wp}: the sampling interval, the random start, the value of the population sampled (the "
           "remaining balances after the key items are taken out) and the total sample size (key items plus "
           "selections). Then add every sample item with its basis.",
}
REPLY = {
    "title": "Confirmation — {item} {name}",
    "request": "We asked {name} to confirm the balance they owed {company} at {ye}: {book}.",
    "agree": "Reply received {date}: \"We confirm that the balance is correct.\"",
    "transit": "Reply received {date}: \"Our records show {conf}. We paid {pay} by bank transfer on {paydate}.\"\n\n"
               "Extract from the {bank} statement: receipt from {name} on {recdate}, {pay}.",
    "returned": "Reply received {date}: \"Our records show {conf}. Goods on invoice {inv} worth {amt} were returned to "
                "you on {retdate}; we have not had a credit note.\"\n\nWarehouse returns log: goods from {name} "
                "received back on {retdate}.",
    "pricing": "Reply received {date}: \"Our records show {conf}. Invoice {inv} was billed at {billed}; the price "
               "agreed on our order was {agreed}.\"\n\nNote from our sales team: \"The customer is right; the old "
               "price list was used.\"",
    "noreply": "No reply by {date}. Alternative procedures — the invoices that make up the balance:",
    "cols": ["Invoice", "Amount", "Proof of delivery"], "pod": "signed {date}", "nopod": "none on file",
}
CONF_PLAN = {
    "title": "Receivables confirmations — testing and evaluation ({wp})",
    "lead": "The sample in {wp} was selected by monetary-unit sampling with a sampling interval of {interval}. "
            "Tolerable misstatement: {tm}. Confidence level: {conf}%. The replies and other evidence are in the "
            "{folder} folder.",
    "h_items": "Result for each item",
    "agreed": "`agreed`: the customer confirms our balance. Audited value = book value.",
    "reconciled": "`reconciled`: the customer shows less only because of a payment they sent on or before {ye} that "
                  "reached our bank after {ye}. Audited value = book value.",
    "supported": "`supported`: no reply, and every invoice in the balance has a proof of delivery dated on or before "
                 "{ye}. Audited value = book value.",
    "exception": "`exception`: any other difference. Audited value = the amount the evidence supports. Code "
                 "`returned-goods` (goods returned to us on or before {ye} with no credit note booked), "
                 "`pricing-error` (we invoiced above the agreed price) or `not-delivered` (no reply, and an invoice in "
                 "the balance has no proof of delivery dated on or before {ye}; the audited value leaves those "
                 "invoices out).",
    "h_eval": "Evaluation",
    "eval1": "Misstatement of an item = book value − audited value. For a key item the misstatement counts as it is. "
             "For any other item, its tainting = misstatement ÷ book value.",
    "eval2": "Projected misstatement = sampling interval × (sum of the taintings) + key item misstatements.",
    "eval3": "Upper misstatement limit = sampling interval × (F0 + t1 × (F1 − F0) + t2 × (F2 − F1) + …) + key item "
             "misstatements, where t1 ≥ t2 ≥ … are the taintings from largest to smallest and Fk is the confidence "
             "factor for k errors at our confidence level:",
    "fcols": ["Errors (k)", "Fk at 90%", "Fk at 95%"],
    "eval4": "Round both figures to the nearest whole {unit} (halves round up) only at the end. Conclude `accepted` "
             "if the upper misstatement limit is not more than tolerable misstatement, otherwise `not-accepted`.",
    "h_adj": "Adjustment",
    "adj1": "If the total misstatement found (the sum over all items, not projected) is {ct} or more, post one "
            "adjusting journal dated {ye}: debit 4000 Sales of goods (department SAL), credit 1100 Trade receivables.",
    "adj2": "If that total is more than {pm}, the engagement owner ({owner}) approves the adjustment before it is "
            "posted.",
}
AUDIT_MEMO = "Audit adjustment: receivables confirmations"
CUTOFF = {
    "title": "Revenue cut-off test — year ended {ye}",
    "wp": "Working paper: {wp}.",
    "scope": "Test every sales invoice dated from {start} to {end} with a net value of {thr} or more. The population "
             "in {wp} lists all invoices in that window; invoices below {thr} are not tested.",
    "evidence": "The shipping documents are in the {folder} folder, one for each delivery.",
    "rule": "Revenue belongs to the period in which control of the goods passed to the customer: for EXW and FCA, the "
            "date the goods left our warehouse; for DAP and DDP, the delivery date on the proof of delivery.",
    "results": "Record each tested invoice as `correct` when the invoice date and the control date fall in the same "
               "year, `early` when the invoice is dated in {y1} but control passed in {y2}, and `late` when the "
               "invoice is dated in {y2} but control passed in {y1}.",
    "adj": "Then post one adjusting journal dated {ye} that reverses on {jan1}: for early invoices, debit 4000 Sales "
           "of goods (department SAL) and credit 2400 Deferred income with their total net value; for late invoices, "
           "debit 1150 Accrued income and credit 4000 Sales of goods (department SAL) with their total net value.",
}
CUTOFF_MEMO = "Year-end revenue cut-off adjustment"
SHIPPING = {"title": "Delivery note {dn} — invoice {inv}", "customer": "Customer: {name}", "term": "Incoterm: {term}",
            "dispatch": "Left our warehouse: {date}", "pod": "Proof of delivery: signed by the customer on {date}"}

REQ = {
    "feed-categorize": "Could you clear the March lines in our current account's bank feed? Categorize what the bank "
                       "feed rules cover and send the rest to review. Leave the April lines for now. Today is {today}.",
    "feed-match": "Please match the March receipts and payments in the bank feed against our open invoices and "
                  "bills. The {processor} payout report is in the workspace. April can wait. Today is {today}.",
    "sales-vat": "Please post the March draft sales invoices with the right VAT codes so they can go out today, "
                 "{today}.",
    "purchase-vat": "The March supplier bills are in the {folder} folder. Could you enter them in the books with the "
                    "right accounts and VAT codes? Today is {today}.",
    "vat-return": "Can you prepare and file our VAT return for January to March 2027 and post the settlement? Today is "
                  "{today}.",
    "budget-variance": "March is closed. Please load the March actuals into the budget system and flag the variances. "
                       "Today is {today}.",
    "reforecast": "Please prepare the Q1 reforecast in version FC-Q1 and publish it. The planning notes are in "
                  "{notes}. Today is {today}.",
    "mus-selection": "Please select the sample for the receivables confirmations in working paper {wp} as the "
                     "sampling plan says, and record it. Today is {today}.",
    "detail-testing": "The confirmation replies for working paper {wp} are in the {folder} folder. Please record the "
                      "results, evaluate the sample and book the adjustment if one is needed. Today is {today}.",
    "cutoff-test": "Please do the year-end revenue cut-off test in working paper {wp} and post the cut-off "
                   "adjustment. The shipping documents are in the {folder} folder. Today is {today}.",
}
