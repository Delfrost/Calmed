# CalMed market assessment — 14 November 2026

> Baseline assessment before the implementation pass. Code findings below describe the earlier version; consult docs/PILOT_RUNBOOK.md for current behavior and remaining live-pilot requirements. The simulated panel result is unchanged and is not real demand validation.

**Verdict: a plausible focused polyclinic business, but demand is unvalidated and the current version is not ready for live patient operation.** Recommend completing a narrow OPD-to-pharmacy-to-billing workflow, validating it with five nearby clinics and earning repeat usage before broad expansion. No defensible probability of success or national market-share estimate follows from this research.

Buyer/geography confirmed by founder: Indian owner-run single-location polyclinics, 2–5 doctors, optional attached pharmacy. Avoid launching simultaneously at solo doctors, hospitals, chains and independent chemists. Existing competitors already cover much of the feature list; adoption, accuracy, migration and service are the opportunity to test.

## Consumer panel

**0 buy, 20 pass.** Reasons: trust 13, price 5, habit 2. All three segments had zero buys: attached-pharmacy polyclinics 0/10, incumbent-software clinics 0/8, two-doctor clinics without pharmacy 0/2. All behaviour groups were also zero, so no positive buying segment can honestly be inferred. The tiny no-pharmacy group cannot support broad conclusions.

Illustrative simulated quotes, never testimonials:

- Trust, P002: “My current software already runs the clinic, and I cannot justify retraining rotating staff for an unproven replacement.”
- Price, P001: “I cannot justify nearly INR 50,000 in the first year plus migration effort without seeing a clear improvement.”
- Habit, P014: “We already pay for software that the staff know, and I do not see a strong enough reason to put everyone through a change.”

Repeated conditions in the free-text answers: demonstrated real workflow, parallel pilot, witnessed recovery/export, comparable clinic references and clearer first-year migration cost. Literal non-exclusive counts: 11 mention a demo/demonstration, 10 a pilot, 3 a trial, 7 a restore, 6 a reference and 3 a waiver. These are text counts, not independent respondent categories.

These are simulated buyers. They are useful for objections and wording, poor at real conversion prediction, and can lean agreeable; treat any positive simulated rate as an upper bound, not a forecast. Here the zero result concerns this specific conditional prelaunch offer, not all future versions. No actual customers were interviewed. A new vendor's readiness limitations were explicitly included, which likely increases rejection; that is a plausible explanation, not an experimentally identified cause.

The user reduced the initial 100-person deal to 20 after 15 completed. Retained P001–P020, no redeal: realized shares differ from customer.json's target weights. Exactly 20 individual buyer agents wrote the answers; none evaluated P021–P100. Inactive unused briefs and original-deal-100.json preserve the audit trail. All active buyers saw the same pitch. The generic skill's USD personal-income label was uniformly changed to INR before any brief was run; prices are INR. Generic generated currency labels were normalized to INR with no numeric conversion. Original seed 14112026 belongs to the 100-person deal; reproducing this subset requires that original deal and first 20, not a fresh 20-person initialization.

## Keep and complete

| Keep in launch scope | Why |
|---|---|
| Reception, walk-ins, appointments and patient history | Daily use and easier onboarding |
| Fast prescriptions, reusable templates and printing | Directly visible doctor value |
| Pharmacy dispensing, batches/expiry, stock changes and billing | Coherent polyclinic workflow, subject to persistence and accuracy checks |
| Visiting-doctor payout statements | Possible owner value; currently a demo and must be built before sale |
| Clear daily collections and reconciled reports | Make value demonstrable rather than a dashboard claim |
| Safe patient access, working exports, backup restore and permissions | Necessary for a credible operational product |

Defer IPD/OT/TPA expansion and a broad hospital positioning until OPD is stable. TPA record CRUD does not establish live insurer integration. Keep telemedicine optional rather than a core differentiator. Keep clinical AI optional, doctor-reviewed and usage-capped after validation; no automated diagnosis, prescribing or exhaustive interaction-check claims. Current AI uses templates without an API key and has an external-provider dependency when enabled. Data exchange/certification, messaging automation, payment processing and offline operation should only appear in sales materials when separately implemented and verified.

## Readiness evidence from current source

This is a targeted code inspection, not a full security audit, deployment certification or runtime test.

- src/app/api/patient-portal/route.ts:7–65 accepts a phone-number lookup and returns patient history without OTP or patient-session verification. Its doctor relations include full User records rather than an explicit safe projection. Restrict access and response fields before real-data pilots.
- src/middleware.ts:33–43 makes strict page-role routing opt-in. Backend role and tenant enforcement must be checked independently; page redirects are insufficient.
- src/app/(dashboard)/admin/payouts/page.tsx:34,72,83 uses demo payout state; a bank-transfer success message does not execute a transfer.
- src/app/(dashboard)/admin/settings/page.tsx:33 shows a save toast without persisting configuration.
- src/app/(dashboard)/pharmacist/page.tsx:43,113 uses INITIAL_MEDICINES/local state. Existing prescription APIs do not prove the complete inventory screen is production-connected.
- src/app/api/ai/clinical-assist/route.ts contains template fallback and an external Gemini call; no independent clinical validation was supplied.

The existing Graphify graph (631 nodes) was queried using its vocabulary: clinic pharmacy billing payout patient portal auth. Traversal confirmed module relationships but was output-truncated; current source inspection, not graph completeness, supports the specific readiness findings above.

## Pricing and commercial path

Lead with Core INR 3,999/month or 39,990/year plus 9,999 onboarding, conditional on completing launch scope. Lower-scope Starter 1,999/month or 19,990/year plus 4,999 onboarding is an untested secondary option. Quote a customer-hosted perpetual Core license at 149,000, with 12 months support/updates and optional maintenance 29,999/year thereafter; infrastructure is separate. Subscription is the preferred launch model. See pricing.md for entitlements, pilot terms, price tests and cost assumptions.

Under the illustrative annual-plan model, contribution is 73%, recurring break-even 25 clinics, and 50 clinics yield 166,625 recognized monthly revenue and 61,625 operating surplus before tax. These are modeled amounts including a 30,000 founder allowance, not achieved results. The assumed first-year ramp still loses 4,845 operationally and 104,845 after startup reserve. It needs a 330,265 funding proxy on recognized revenue; annual collection timing differs. Do not mistake exit-month MRR for full-year sales. No panel-based acquisition forecast was used.

## First commercial test

1. Complete and verify persistent core workflows, patient authentication, server-side access checks, restore/export and billing/stock reconciliation. Demonstrate using synthetic data first.
2. Recruit five reachable polyclinics through direct founder demos, with written pilot acceptance criteria and clear first-year cost. Only use real patient data after readiness gates pass and appropriate agreements are in place.
3. Watch reception, doctors and pharmacy complete actual tasks. Record failures, time to complete, support minutes, collection mismatches and stock adjustments.
4. Compare INR 2,999 and INR 3,999 monthly offers with equivalent scope and setup. Track actual payments and retention rather than verbal interest.
5. Suggested internal continuation gate, not an industry benchmark: at least three of five pilots pay and four of five remain weekly active after 60 days, with accurate reconciliation and support effort affordable under the price. Revise the offer or scope if these fail; do not expand IPD to compensate for poor adoption.

Before substantial spend, improve the offer's proof and migration conditions using these consumer findings, then revisit pricing with real paid-pilot data. More features alone do not address the leading objections.

Supporting research: competitors.md / competitors.csv, panel/results.md / panel/results.json, pricing-curve.md, pricing.md, numbers.json, cfo.md and cfo-sources.md. Only research artifacts were created; application code was not changed.
