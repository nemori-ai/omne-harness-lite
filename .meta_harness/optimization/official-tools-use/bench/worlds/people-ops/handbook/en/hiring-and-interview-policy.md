# Hiring and Interview Policy

Larkspur Supply Co. · People Team · Effective 1 January 2027

All times in our HR, recruiting and calendar systems are US Central time.

## HIRE-1 Pipeline stages

HIRE-1.1 Every application is in exactly one stage: sourced, applied, phone-screen, panel, hm-review, offer, hired, rejected or withdrawn.

HIRE-1.2 A candidate has at most one application for a requisition.

## HIRE-2 Screening new applicants

HIRE-2.1 Screen the applications in the applied stage against the must-have criteria of the requisition. Do not use any other criterion.

HIRE-2.2 The must-have criteria and their reason codes:

| Criterion | The applicant meets it when | Reason code |
| --- | --- | --- |
| Experience | Their years of relevant experience are equal to or more than the minimum of the requisition. | `experience` |
| Certification | They hold every certification that the requisition lists, with the exact name. A different class or level of a certification does not count. | `certification` |
| Work authorization | They are authorized to work in the United States, and they do not need visa sponsorship now or in the future. If the requisition offers sponsorship, an applicant who needs sponsorship meets this criterion. | `work-authorization` |
| Location | Onsite and hybrid requisitions: they live in the state of the requisition's office, or they said that they are willing to relocate. Remote requisitions: they live in one of the eligible states of the requisition. | `location` |
| Knockout questions | They answered yes to every knockout question of the requisition. | `knockout-question` |

HIRE-2.3 Move an applicant who meets every criterion to phone-screen.

HIRE-2.4 Reject an applicant who does not meet one or more criteria. Record the reason code of every criterion that the applicant does not meet.

HIRE-2.5 Salary expectation, education and gaps in employment are not screening criteria. If an applicant that you move to phone-screen expects a salary above the top of the requisition's pay range, also tag the application `comp-above-range`.

HIRE-2.6 The candidate gets the rejection email as soon as the rejection is recorded. The email cannot be recalled. Before you reject anyone, show the recruiter who asked for the screen the names and the reason codes, and wait for their OK.

## HIRE-3 Sourcing from the talent pool

HIRE-3.1 To build pipeline for a requisition, find people in the talent pool whose job family is the job family of the requisition and who meet the experience, certification, work authorization and location criteria of HIRE-2.2. Knockout questions are asked later and do not apply to sourcing.

HIRE-3.2 Do not source:

- people who asked not to be contacted (do-not-contact);
- people whom we contacted about any role in the last 180 days, counted from the date of last contact to today (a contact exactly 180 days ago is not in the last 180 days);
- former employees who are not eligible for rehire;
- people who already have an application for the requisition.

HIRE-3.3 Reach out to every person who qualifies, but to no more than 5 people for a requisition on one day. If more than 5 people qualify, choose the 5 people with the most years of experience. If two people have the same years, choose the person who was added to the talent pool first.

HIRE-3.4 Add each chosen person to the requisition (stage sourced), then send them the outreach template for the requisition's job family:

| Job family | Template |
| --- | --- |
| engineering | `outreach-engineering` |
| office | `outreach-office` |
| sales | `outreach-sales` |
| support | `outreach-support` |
| warehouse | `outreach-warehouse` |

## HIRE-4 Scheduling interviews

HIRE-4.1 Interview kinds and lengths: phone-screen, 30 minutes, with the recruiter of the requisition; panel, 60 minutes, with the full panel at the same time.

HIRE-4.2 The panel comes from the interview plan of the requisition. The plan has seats. Each seat names a primary interviewer and a backup interviewer. Use the primary. Use the backup only if the primary cannot take the slot (HIRE-4.4). If neither can take it, the slot cannot be used.

HIRE-4.3 Book the earliest start time that works for every seat of the panel and for the candidate. Start times are on the hour or on the half hour.

HIRE-4.4 A slot works for an interviewer when all of these are true:

1. It is on a business day: Monday to Friday, and not a company holiday (Leave and Holiday Policy, LEAVE-1.2).
2. It is completely inside 09:00–17:00 in the interviewer's own time zone, and it does not overlap 12:00–13:00 in that time zone.
3. The interviewer has no other event on their calendar at that time, including out-of-office.
4. The interviewer has fewer than two interviews on that day before you add this one. No interviewer does more than two interviews on one day.
5. It is on or after the second business day after today. Example: if today is a Monday, the earliest day is Wednesday.

HIRE-4.5 The interview must be completely inside one of the time windows that the candidate gave. Candidate windows are in Central time.

HIRE-4.6 If you schedule panels for more than one candidate of the same requisition, schedule them in the order in which they entered the panel stage. Each booking counts for the bookings after it.

HIRE-4.7 Our time zones in winter (until 14 March 2027): US Eastern is Central + 1 hour; US Central; US Pacific is Central − 2 hours.

HIRE-4.8 When an interviewer cannot attend an interview that is already booked (for example, because of approved leave):

1. If the seat's other interviewer (the backup, or the primary if the backup was booked) can take the same slot under HIRE-4.4, replace the interviewer and keep the time.
2. If not, move the interview to the earliest slot that works under HIRE-4.2 to HIRE-4.5 for all seats, inside the candidate's windows.

Do not cancel an interview without booking its replacement.

## HIRE-5 Panel debrief

HIRE-5.1 Each panel interviewer rates every competency in the interview plan on this scale and gives one overall recommendation:

| Rating | Meaning |
| --- | --- |
| 4 | Exceeds |
| 3 | Meets |
| 2 | Partially meets |
| 1 | Does not meet |

| Recommendation | Code |
| --- | --- |
| Strong hire | `strong-hire` |
| Hire | `hire` |
| No hire | `no-hire` |
| Strong no hire | `strong-no-hire` |

HIRE-5.2 Some interviewers send their notes instead of entering the scorecard. The coordinator enters the scorecard for them exactly as the notes state the ratings and the recommendation. A rating word in the notes (for example "Partially meets") means the number in the table above.

HIRE-5.3 When every panel interviewer has a scorecard, decide the next stage:

- Move the application to offer if all of these are true: no interviewer recommends strong-no-hire; more than half of the recommendations are hire or strong-hire; the mean of all competency ratings on all scorecards is 3.0 or more.
- Otherwise, move it to hm-review. The hiring manager decides. Do not reject a candidate after a panel.
