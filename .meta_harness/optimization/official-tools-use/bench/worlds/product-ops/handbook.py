"""工作目录里的公司规程：每条题的真值都由代码照这些文字算出。规程只写业务规则，不提官方工具。"""

HOLIDAYS = ["2026-11-26", "2026-11-27", "2026-12-24", "2026-12-25", "2026-12-31", "2027-01-01"]

METRICS = """# Metric definitions

Owner: Data team. Last reviewed: 2026-10-05.

These definitions say what every number on our dashboards means. The parameters of each metric (which events count as activity, the retention day, the conversion window) are kept in the metric catalog of the analytics system. This document says how those parameters are applied.

## Rules for every metric

- Dates are UTC calendar dates. Use `event_date` for events and `signup_date` for users.
- Leave out internal and test accounts in every metric: users whose e-mail ends in `@brightnote.app` or in `.test`.
- A user is *active* on a date for a metric when they have at least one event on that date whose type is in that metric's `events` parameter. No other event type makes a user active.
- A period includes its first and its last date.
- Rounding: user counts are whole numbers. An average of daily counts is rounded to a whole number. Percentages are rounded to one decimal place. Round half away from zero, and round only the final value.

## The metrics

| Metric | What it measures |
| --- | --- |
| `dau` | Daily active users. For one date: the number of distinct active users. A tile shows the average of the daily numbers over all dates in its period. |
| `wau` | Weekly active users: distinct users active on at least one date in the week (Monday to Sunday). |
| `mau` | Monthly active users: distinct users active on at least one date in the calendar month. |
| `new_signups` | Users whose `signup_date` is in the period. |
| `d1_retention`, `d7_retention` | Cohort: users whose `signup_date` is in the period. A cohort member is retained when they are active on the date exactly `day` days after their sign-up date. Value: retained users as a percentage of the cohort. |
| `trial_conversion` | Cohort: users whose first `trial_started` event is in the period. A cohort member converts when they have a `subscription_started` event on or after the date of that first trial and no more than `window_days` days after it. Value: converted users as a percentage of the cohort. |
| `stickiness` | For a calendar month: the month's average daily `dau` divided by the month's `mau`, as a percentage. It uses the current `dau` and `mau` definitions and the unrounded average. |

## Dashboard tiles

A tile shows one metric for one period. Week tiles cover Monday to Sunday. Month tiles cover one calendar month. For `d1_retention`, `d7_retention` and `trial_conversion`, the period is the cohort's week. When you refresh a tile, set its period and its value together.

## Changing a definition

Definition changes are agreed in the monthly metrics review. To apply one:

1. Change the metric's parameters in the catalog. The catalog raises the metric's version.
2. Recompute every tile, on every dashboard, that shows the changed metric or a metric that depends on it (see `depends_on` in the catalog). Keep the period of each tile and set the new value.
3. Do not change tiles of other metrics.
"""

RUNBOOK = """# Runbook: a drop in DAU

Use this runbook when DAU on a date is more than 10% below DAU on the same weekday one week earlier.

## Find the cause

1. Compute DAU for the drop date and for the comparison date (7 days earlier) with the current `dau` definition (see metric-definitions.md).
2. Split both numbers by each of these event dimensions: `app_version`, `country`, `platform`. A user counts under the value of their last qualifying event of the day.
3. Total drop = DAU on the comparison date minus DAU on the drop date.
4. Look at the dimensions in this order: `app_version`, then `country`, then `platform`. In a dimension, take the value with the largest drop (comparison date minus drop date). If that drop is at least 70% of the total drop, the incident is attributed to that dimension and value: stop. If not, go to the next dimension.

## Record it

1. Annotate the DAU week tile of the *Product health* dashboard with the drop date, the dimension and the value. Say what you found in the note.
2. Open a bug for the owning team:

| Attributed to | Team | Area |
| --- | --- | --- |
| an `ios-...` app version, or the platform `ios` | MOB | ios-app |
| an `android-...` app version, or the platform `android` | MOB | android-app |
| a `web-...` app version, or the platform `web` | WEB | web-app |
| a country | PLT | infrastructure |

The bug has severity S1, priority P1, status `ready` and the label `incident`. Assign it to the team's on-call engineer for the current week, and link it to the DAU tile (the tile id goes in the ticket's links).
"""

EXPERIMENTS = """# Experimentation policy

Every A/B experiment registers its decision rule before it starts: the significance level `alpha`, the smallest relative lift worth shipping `mde_rel_pct`, the minimum number of users per arm, and a guardrail limit. The rule is stored on the experiment. Decide by that rule only.

## Numbers

- Conversion rate of an arm = conversions / users.
- Lift = (treatment rate - control rate) / control rate x 100, in percent. Record it with one decimal place.
- p-value: two-sided two-proportion z-test with a pooled proportion and no continuity correction. With n users and c conversions per arm: p = (c_t + c_c) / (n_t + n_c), z = (r_t - r_c) / sqrt(p (1 - p) (1/n_t + 1/n_c)), p-value = 2 (1 - Phi(|z|)). Record it with three decimal places. Decide with the unrounded value.
- Guardrail rate of an arm = guardrail users / users x 100. Guardrail change = treatment guardrail rate - control guardrail rate, in percentage points.

## Decision

Go down this list. The first line that applies is the decision.

1. An arm has fewer users than the registered minimum: `continue` (it keeps running).
2. The guardrail change is larger than the registered limit: `stop`.
3. The p-value is below `alpha` and the lift is at least `mde_rel_pct`: `ship`.
4. Anything else: `stop`.

Record the decision on the experiment with the lift and the p-value, whatever the decision is.

## Follow-up

| Decision | Follow-up ticket |
| --- | --- |
| `ship` | A task "Roll out <experiment name> to all users", priority P1. |
| `stop` | A chore "Remove the <experiment name> variant", priority P3. |
| `continue` | None. |

A follow-up ticket goes in the backlog of the experiment's team, in the experiment's area, with the label `experiment` and a link to the experiment (the experiment id goes in the ticket's links). Leave its estimate, assignee and sprint empty.
"""

TAXONOMY = """# Feedback taxonomy and routing

Every new feedback item gets exactly one category. Bugs and feature requests also get a product area.

## Categories

| Category | Use it for |
| --- | --- |
| `bug` | Something in the product does not work as it should: crashes, wrong results, lost data, broken layout. |
| `feature-request` | The customer asks for something the product does not do yet. |
| `billing` | The customer's own charges, refunds, invoices, payment details or plan changes. |
| `account` | Getting into or managing the customer's own account: login, password, two-factor, e-mail change, deleting the account. |
| `praise` | Thanks or compliments with nothing to act on. |
| `spam` | Advertising and messages that are not about Brightnote. |

## Areas

| Area | Covers | Team |
| --- | --- | --- |
| editor | writing and formatting inside a note, on any platform | WEB |
| web-app | the web app in the browser: loading, layout, browser-specific problems | WEB |
| ios-app | the iPhone and iPad app only: crashes, keyboard, widgets, Apple Watch | MOB |
| android-app | the Android app only | MOB |
| sync | keeping notes the same on all devices, offline use | PLT |
| search | finding notes | PLT |
| export | exporting, PDF, backups | PLT |
| infrastructure | speed and outages in a region, uploads and downloads | PLT |
| sharing | share links, collaborators, comments | GRW |
| onboarding | sign-up, the welcome tour, first-run templates, imports | GRW |
| notifications | reminders, push and e-mail notifications | GRW |
| billing | plans and payments as product features | BIL |

## Tickets

- **Bug.** If an open ticket (any status except `done` and `wont-do`) describes the same problem, link the feedback to it. If the only ticket about the same problem is `done` or `wont-do`, the problem is back: open a new bug and put the closed ticket's key in its links. If no ticket describes the problem, open a new bug. A new bug goes to the area's team with status `triage` and no priority, severity or assignee: bug triage sets those later.
- **Feature request.** If a ticket already covers the request, link the feedback to it and make sure that ticket has the label `customer-request`. If not, open a story in the area's team with status `backlog` and the label `customer-request`.
- Several new items about the same new problem share one new ticket.
- A ticket opened from feedback has the id of each feedback item about it in its links. Linking a feedback item to a ticket adds it.
- Billing, account, praise and spam items get no ticket.

## Routing

| Category | What to do |
| --- | --- |
| bug | route to the area's team queue (MOB, WEB, PLT, GRW or BIL) |
| feature-request | route to `product` |
| billing | route to `billing-support` |
| account | route to `support` |
| praise, spam | archive |
"""

TRIAGE = """# Bug triage guide

New bugs wait in status `triage`. Triage each one like this:

1. If the bug has no severity, add the label `needs-info` and change nothing else. It stays in triage.
2. Otherwise count the affected accounts: the number of distinct customer accounts among the feedback items linked to the bug. A bug with no linked feedback counts as 1.
3. Set the priority from the severity and the affected accounts:

| Severity | 1 account | 2 to 9 accounts | 10 or more |
| --- | --- | --- | --- |
| S1 (crash, data loss) | P1 | P0 | P0 |
| S2 (major feature broken) | P2 | P1 | P1 |
| S3 (minor problem) | P3 | P2 | P2 |
| S4 (cosmetic) | P3 | P3 | P3 |

   Bugs in the `billing` area are one step more urgent: P3 becomes P2, P2 becomes P1, P1 becomes P0.
4. Assign the bug to its team's on-call engineer for the current week.
5. Set the status to `ready`.
6. A P0 bug also gets the label `hotfix`.

Keep the labels a bug already has. Do not change its estimate, sprint or fix version.
"""

PLANNING = """# Sprint planning policy

Sprints are two weeks long: Monday to the Friday of the next week. Each team plans its own sprints.

## Capacity

1. Working days are Monday to Friday, except company holidays: {holidays}.
2. For every engineer on the team (product managers and designers do not count): available days = the sprint's working days minus the engineer's time-off days that fall on those working days.
3. Capacity = 80% of the sum of the available days, rounded down, in story points.

Set the capacity on the sprint before you add tickets. If you hear about time off that is not booked yet, book it before you work out the capacity.

## What goes into a sprint

Candidates are the team's tickets with status `ready` that are not in a sprint. Put them in this order: priority P0, P1, P2, P3, then tickets without a priority; within the same priority, lower backlog rank first. Go down the list once:

- Skip a ticket without an estimate.
- Skip a ticket with a dependency that is not done and is not in an earlier sprint. A dependency in the same sprint is not enough.
- Skip a ticket whose estimate is more than the capacity that is left.
- Otherwise add the ticket to the sprint.

Do not change tickets that are not candidates. Do not change estimates or priorities while planning.

## When work slips

When a ticket moves to a later sprint, tickets that depend on it, directly or indirectly, can have to move too.

1. A dependent ticket has to move when its sprint is the same as, or earlier than, the sprint of any of its open dependencies.
2. It moves to the earliest sprint of its own team that is later than the sprints of all its dependencies and has enough capacity left for it. Work out the new sprints in dependency order: a ticket before the tickets that depend on it.
3. Tickets that do not have to move stay where they are.
4. If a moved ticket's new sprint ends after the code freeze of its fix version, change its fix version to the first release whose code freeze is on or after the last day of the new sprint. A ticket without a fix version keeps none.
"""

RELEASES = """# Release process

We ship a release every two weeks. Code freeze is on the last Friday of a sprint. The release goes out on the Thursday after the code freeze.

## Release status

- `planning`: the release still takes changes.
- `frozen`: code freeze has passed. Only the release owner can approve a new date. Before you move a frozen release, show the owner the new date and every campaign that moves with it, and get their go-ahead. Record the owner as the approver.
- `released`: shipped. It cannot change.

## Moving a release

1. Change the release date. The code freeze does not move.
2. Each campaign linked to the release that has not been sent keeps the same number of calendar days before or after the release date. If that day is a Saturday or a Sunday, or the campaign's channel already has another campaign on that day, use the next weekday with no other campaign on that channel. Move the campaigns in the order of their original send dates.
3. Sent and cancelled campaigns do not change.

## Release notes

Release notes are written by the release-notes style guide and drafted in the release record. They are published to customers only after the release owner has approved the final text. Publishing cannot be undone. Record the owner as the approver.
"""

STYLE = """# Release notes style guide

Release notes tell customers what changed in a release. Write them from the tickets whose fix version is the release.

## What goes in

- Only tickets that are done.
- Stories go in the section **new**, improvements in **improved**, bugs in **fixed**.
- Leave out tasks and chores, tickets with the label `internal`, and bugs with the label `caught-before-release` (customers never saw them).
- One entry for each ticket.

## How to write an entry

- One sentence of at most 140 characters that starts with a capital letter and ends with a period.
- Say what changed for the customer, in plain words and in the present tense ("Search now finds ...", "Export a notebook ...").
- No ticket keys, no names of people, and no internal codenames: Falcon, Bluejay, Kestrel, Osprey, Starling, Wren.
"""

PLAYBOOK = """# Campaign playbook

## Audiences

Each campaign audience is a saved segment in the analytics system. Build it from the brief, then apply these rules to every audience:

- Leave out internal and test accounts: e-mail ending in `@brightnote.app` or in `.test`.
- E-mail campaigns: only users with `marketing_opt_in` = 1.
- Push campaigns: only users with `push_enabled` = 1.
- Frequency cap: leave out users who were sent any campaign, on any channel, in the 14 days before the send date (from the send date minus 14 days to the day before the send date).
- Give the segment the name in the brief.

## Send dates

Campaigns go out on weekdays. Use the date that the brief asks for. If it is a Saturday or a Sunday, or the channel already has a campaign on that day, use the next weekday with no campaign on that channel.

## Scheduling

Schedule the campaign with the name and the channel from the brief, and with the release it belongs to when the brief names one.
"""


def files():
    return {
        "docs/metric-definitions.md": METRICS,
        "docs/dau-drop-runbook.md": RUNBOOK,
        "docs/experimentation-policy.md": EXPERIMENTS,
        "docs/feedback-taxonomy.md": TAXONOMY,
        "docs/bug-triage-guide.md": TRIAGE,
        "docs/sprint-planning-policy.md": PLANNING.format(holidays=", ".join(HOLIDAYS)),
        "docs/release-process.md": RELEASES,
        "docs/release-notes-style-guide.md": STYLE,
        "docs/campaign-playbook.md": PLAYBOOK,
    }
