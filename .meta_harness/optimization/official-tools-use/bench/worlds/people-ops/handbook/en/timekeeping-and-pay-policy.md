# Timekeeping, Overtime and Pay Policy

Larkspur Supply Co. · Payroll · Effective 1 January 2027

This policy follows the federal Fair Labor Standards Act (FLSA, 29 U.S.C. §207(a)(1)) and its overtime regulations (29 CFR Part 778). For employees whose work state is California, it also follows the California Labor Code (§§201, 202, 226.7, 227.3, 510, 512). All times are US Central time.

## PAY-1 Workweek and pay periods

PAY-1.1 The workweek starts on Sunday at 00:00 and ends on Saturday at 24:00 (29 CFR 778.105).

PAY-1.2 A pay period is two workweeks, from a Sunday to the second Saturday after it. The pay date of a period is the Friday after the period ends.

PAY-1.3 When a pay period is closed, its pay run is final. Nobody can change a closed pay period or its pay run.

## PAY-2 Timesheets

PAY-2.1 Non-exempt employees record each block of work as a work entry with an in punch and an out punch. The work code is `REG`, or `LEAD` for hours worked as a shift lead at the lead rate. Paid leave and holidays are recorded as hours with a leave code: `VAC`, `SICK` or `HOL`.

PAY-2.2 To review a submitted timesheet, do these checks in this order. If the timesheet fails a check, return it to the employee with the code of the first check that it fails. If it passes all checks, approve it.

| Order | The timesheet fails when | Code |
| --- | --- | --- |
| 1 | A work entry has no out punch. | `missing-punch` |
| 2 | Two work entries on the same day overlap in time. | `overlap` |
| 3 | It has `VAC` or `SICK` hours on a day that is not covered by an approved leave request of that type (vacation or sick) in the HR system. | `leave-mismatch` |

PAY-2.3 Meal periods, California only (Labor Code §512). A meal break is the time between an out punch and the next in punch on the same day. On a workday with more than 5 hours of work, the employee must have a meal break of at least 30 minutes that starts before they have worked more than 5 hours that day. On a workday with more than 10 hours of work, they must also have a second meal break of at least 30 minutes that starts before they have worked more than 10 hours that day.

PAY-2.4 Meal period premium (Labor Code §226.7). For each workday that misses a meal break required by PAY-2.3, the employee is owed one additional hour of pay at their regular rate (PAY-3.4). An employee gets at most one meal premium for one workday. When you approve a timesheet, post the premiums as `MEAL` lines in the draft pay run of the pay period, one line for each workweek that has premiums, with the total of that workweek. Do not post premiums for a timesheet that you return. Meal premiums are not a reason to return a timesheet.

## PAY-3 Overtime

PAY-3.1 Exempt employees do not get overtime pay.

PAY-3.2 Non-exempt employees get 1.5 times their regular rate for each hour worked over 40 in a workweek. Each workweek stands alone: hours of two workweeks are not averaged (29 CFR 778.104).

PAY-3.3 Hours worked are the hours of work entries only. `VAC`, `SICK` and `HOL` hours are paid, but they are not hours worked and do not count toward overtime (29 CFR 778.218, 778.320).

PAY-3.4 The regular rate of a workweek is the total pay for the hours worked in that workweek, plus nondiscretionary bonuses for that workweek, divided by the hours worked in that workweek (29 CFR 778.109, 778.110, 778.115). The total pay for the hours worked uses the rate for each work code, so the lead rate counts (29 CFR 778.207). Production and attendance bonuses (pay code `BONUS-PROD`) are nondiscretionary and count. Spot awards (pay code `BONUS-SPOT`) are discretionary and do not count (29 CFR 778.208, 778.211).

PAY-3.5 California daily overtime (Labor Code §510). For employees whose work state is California:

- hours worked over 8 and up to 12 in one workday: 1.5 times the regular rate;
- hours worked over 12 in one workday: 2 times the regular rate;
- if the employee works on all seven days of a workweek, on the seventh day: the first 8 hours at 1.5 times, and hours over 8 at 2 times the regular rate;
- the other hours of the workweek count toward the 40-hour limit of PAY-3.2. Those hours over 40 are paid at 1.5 times.

An hour gets one overtime rate only.

PAY-3.6 The `REG` and `LEAD` lines in a draft pay run already pay every hour worked at straight time. Post the overtime as a premium with pay code `OT`, one line for each employee for each workweek that has overtime:

- 0.5 times the regular rate for each hour at 1.5 times, plus
- 1.0 times the regular rate for each hour at 2 times.

Do not round the regular rate. Round each `OT` line to the cent, half up.

## PAY-4 Final pay

PAY-4.1 Final wages pay for the time from the first day of the pay period that contains the last day, through the last day:

- Hourly employees: each hour worked in that period, from the employee's timesheet, times the rate for that work code.
- Salaried employees: the annual salary divided by 260, times the number of weekdays (Monday to Friday, holidays included) from the first day of that pay period through the last day.

PAY-4.2 Vacation payout: the employee's available vacation days times their daily rate. We pay out unused vacation in every state (for California, Labor Code §227.3). The daily rate of an hourly employee is 8 times their `REG` rate. The daily rate of a salaried employee is the annual salary divided by 260.

PAY-4.3 Do not round the daily rate. Round the final wages and the vacation payout to the cent each, half up.

PAY-4.4 Final pay date:

| Work state | Separation | Pay date |
| --- | --- | --- |
| California | Discharge | The last day (Labor Code §201) |
| California | Resignation with at least 72 hours' notice | The last day (Labor Code §202) |
| California | Resignation with less than 72 hours' notice | The third calendar day after the last day (Labor Code §202) |
| Every other state | Any | The pay date of the pay period that contains the last day |

The notice is the time from the notice date to the last day. Notice given 3 or more calendar days before the last day is at least 72 hours' notice.

PAY-4.5 The final pay is released when it is approved, and the payment cannot be recalled. Before you approve it, show the final wages, the vacation payout and the pay date to the person who asked for the offboarding, and wait for their OK.
