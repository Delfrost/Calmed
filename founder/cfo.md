> Planning model, not actual results. All amounts INR before tax. Generic daily fields mean active clinics per month (days_per_month=1). Annual revenue is recognized over 12 months; the funding proxy is not a bank cash-flow forecast. Setup revenue/costs are excluded.

**CFO note:** Annual-plan contribution is INR 2,432.50 per clinic-month (73%). At 50 clinics, operating margin is 37% after INR 60,000 monthly fixed costs. Recurring break-even is 25 clinics. The assumed ramp still loses INR 4,845 in year one before INR 100,000 startup reserve, with a funding proxy of INR 330,265 and no startup payback within year one.

The main uncertainty is acquired and retained clinics: 20% fewer reduces modeled year-one profit to -INR 147,876. Two support hours instead of one raises direct costs to INR 1,300 and break-even to 30 clinics, with year-one loss INR 122,445.

Three tested improvements: reducing support from one hour to half an hour lowers direct costs by INR 200, reduces break-even to 23 clinics and improves year-one profit by INR 58,800; lowering the sales budget by INR 10,000/month reduces break-even to 21 clinics and improves year-one profit by INR 120,000, but could slow acquisition (not modeled); increasing annual price to INR 49,990 lowers break-even to 19 clinics and increases year-one profit to INR 240,155 if the same ramp holds, which is unvalidated. No board report was run, so no board conditions can be marked satisfied. An accountant should check structure, payroll and tax before money moves. Input provenance and exclusions are in cfo-sources.md.

# Unit economics: CalMed annual-plan base case — ALL INPUTS ESTIMATES, INR

Every number below comes from the input file. Nothing is looked up or guessed.

## One active clinic-month

| line | per active clinic-month |
| --- | ---: |
| Price | INR 3,332.50 |
| Allocated hosting, database, storage and backup allowance (estimate) | -INR 250.00 |
| Support: one hour per clinic-month at INR 400 (estimate) | -INR 400.00 |
| Maintenance / incident allowance per clinic (estimate) | -INR 150.00 |
| Subscription collection allowance, approximately 3% (estimate) | -INR 100.00 |
| **Contribution** (what each active clinic-month leaves to pay the fixed costs) | **INR 2,432.50** (73%) |

## The margin that matters

Fixed costs: INR 60,000 a month (Founder compensation allowance (estimate) INR 30,000, Sales, demos and local travel budget (estimate) INR 15,000, Shared tools, administration and specialist help reserve (estimate) INR 15,000).

- **Break-even: 25 active clinic-months active clinics.** Below that you lose money every month.
- **Profit margin at your plan** (50 active clinics): **37%** of every sale, after every cost.
- Capacity: 80 active clinics.

## Year 1, month by month

| month | active clinic-months active clinics | revenue | profit | cumulative (after INR 100,000 startup) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 2 | INR 6,665 | -INR 55,135 | -INR 155,135 |
| 2 | 4 | INR 13,330 | -INR 50,270 | -INR 205,405 |
| 3 | 7 | INR 23,328 | -INR 42,972 | -INR 248,378 |
| 4 | 10 | INR 33,325 | -INR 35,675 | -INR 284,052 |
| 5 | 14 | INR 46,655 | -INR 25,945 | -INR 309,998 |
| 6 | 18 | INR 59,985 | -INR 16,215 | -INR 326,212 |
| 7 | 23 | INR 76,648 | -INR 4,052 | -INR 330,265 |
| 8 | 29 | INR 96,642 | INR 10,542 | -INR 319,722 |
| 9 | 35 | INR 116,638 | INR 25,138 | -INR 294,585 |
| 10 | 42 | INR 139,965 | INR 42,165 | -INR 252,420 |
| 11 | 50 | INR 166,625 | INR 61,625 | -INR 190,795 |
| 12 | 60 | INR 199,950 | INR 85,950 | -INR 104,845 |

- **Year 1 operating profit: -INR 4,845** on INR 979,755 of revenue.
- After the INR 100,000 startup spend: -INR 104,845.
- Startup money earned back: not within year 1.
- Cash you need before it pays for itself: **INR 330,265**.

## What if

| scenario | margin at plan | break-even active clinics | year 1 profit |
| --- | ---: | ---: | ---: |
| Base plan | 37% | 25 | -INR 4,845 |
| Price -10% | 30% | 29 | -INR 102,820 |
| Volume -20% | 28% | 25 | -INR 147,876 |
| Unit costs +15% | 33% | 27 | -INR 44,535 |

## Red flags

- Year 1 loses money on operations (-INR 4,845).
- The startup spend is not earned back within year 1.
