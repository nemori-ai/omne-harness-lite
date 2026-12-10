# Leave and Holiday Policy

Larkspur Supply Co. · People Team · Effective 1 January 2027

## LEAVE-1 Basics

LEAVE-1.1 Leave is taken and counted in whole working days. A working day is Monday to Friday, except company holidays. The HR system counts the working days of each request.

LEAVE-1.2 Company holidays in 2027:

| Date | Holiday |
| --- | --- |
| Friday 1 January | New Year's Day |
| Monday 18 January | Martin Luther King Jr. Day |
| Monday 15 February | Presidents' Day |
| Monday 31 May | Memorial Day |
| Monday 5 July | Independence Day (observed) |
| Monday 6 September | Labor Day |
| Thursday 25 November | Thanksgiving Day |
| Friday 26 November | Day after Thanksgiving |
| Friday 24 December | Christmas Day (observed) |
| Friday 31 December | New Year's Day 2028 (observed) |

LEAVE-1.3 A team is the group of employees who have the same manager.

## LEAVE-2 Vacation

LEAVE-2.1 Vacation accrues by completed years of service on the day:

| Completed years of service | Vacation days a year |
| --- | --- |
| Less than 2 | 15 |
| 2 to less than 5 | 18 |
| 5 or more | 22 |

LEAVE-2.2 The introductory period is the hire date and the 89 calendar days after it. Employees cannot take vacation on a day in their introductory period.

LEAVE-2.3 To decide a pending vacation request, do these checks in this order. Deny the request with the code of the first check that it fails. If it passes all checks, approve it.

| Order | Check | The request fails when | Code |
| --- | --- | --- | --- |
| 1 | Introductory period | A day of the request is in the employee's introductory period (LEAVE-2.2). | `introductory-period` |
| 2 | Balance | Its working days are more than the employee's available vacation balance. | `insufficient-balance` |
| 3 | Blackout | A day of the request is in a blackout period of the employee's department (LEAVE-2.5). | `blackout` |
| 4 | Notice | It is for 3 or more working days, and it was submitted less than 14 calendar days before its first day. | `short-notice` |
| 5 | Coverage | Approving it puts more than one member of the employee's team on approved vacation on the same working day. | `coverage` |

LEAVE-2.4 Decide pending requests in the order they were submitted: earliest submission date first; on the same date, the lower request number first. A request that you approve counts for the requests that you decide after it, for balance and for coverage.

LEAVE-2.5 Blackout periods in 2027 (both dates included):

| Department | Blackout periods |
| --- | --- |
| Finance | 4–15 January; 29 March–9 April |
| Customer Support | 1–5 February |
| Warehouse Operations | 22 February–5 March |
| Sales | 22–31 March |

Other departments have no blackout periods.

## LEAVE-3 Sick leave

LEAVE-3.1 Employees get 10 sick days each calendar year. The HR system shows the available sick balance.

LEAVE-3.2 Approve a pending sick leave request when its working days are not more than the available sick balance. Otherwise deny it with the code `insufficient-balance`. The other checks of LEAVE-2.3 do not apply to sick leave, and sick leave does not count for coverage.

## LEAVE-4 Bereavement leave

LEAVE-4.1 Paid bereavement leave for the death of a family member:

| Relationship | Working days |
| --- | --- |
| Spouse or domestic partner, child, parent, sibling | 5 |
| Grandparent, grandchild, parent-in-law, sibling-in-law | 3 |
| Aunt, uncle, niece, nephew, cousin | 1 |

## LEAVE-5 Parental leave

LEAVE-5.1 Paid parental leave after the birth or placement (adoption or foster care) of a child:

- 16 weeks for the birth parent;
- 8 weeks for a parent who did not give birth, including adoptive and foster parents;
- 4 weeks for any parent who is not yet at the first anniversary of their hire date on the date of the birth or placement.

## LEAVE-6 Jury duty

LEAVE-6.1 We pay full pay for up to 10 working days of jury duty in a calendar year. Jury duty days already approved in the calendar year count against the 10 days.
