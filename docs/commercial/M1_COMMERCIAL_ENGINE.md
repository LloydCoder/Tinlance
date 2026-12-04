# M1 — Commercial Engine

## Lifecycle

`Assessment → Lead → Qualification → Booking → Proposal → Acceptance → Invoice → Payment → Engagement → Onboarding`

M1 uses the existing Lead, Assessment, Opportunity, Booking, Proposal, Invoice and Engagement records. It does not create a parallel CRM or customer/project identity.

## Assessment intake

- The public intake endpoint requires a bounded JSON payload, an idempotency key, rate limiting and schema validation.
- Lead, Assessment, Opportunity and AuditEvent records are created in one database transaction.
- Qualification is a deterministic signal score; it is a routing aid, not an autonomous deal decision.
- Duplicate submissions resolve through the assessment idempotency key; reusing the key with a different intake payload is rejected.
- Growth events are emitted after the transaction and cannot roll back the commercial record.

## Qualification and opportunity lifecycle

Opportunity transitions are enforced by `apps/web/lib/commercial/workflow.ts`. Booking requires the canonical transition sequence:

`QUALIFIED → BOOKING_PENDING → BOOKED`

Disqualified or otherwise ineligible opportunities cannot be booked. The transition writes are conditional and occur in one transaction with audit events.

## Booking

- Availability is evaluated in the requested IANA timezone, on half-hour boundaries, Monday–Friday, 09:00–17:00 local time, with one-hour minimum notice.
- A transaction-scoped advisory lock serializes attempts for the same UTC slot.
- An assessment can have only one booking.
- Reusing an idempotency key with a different booking payload is rejected.
- Slot conflicts, already-booked assessments, ineligible opportunities and transition races return conflict responses rather than generic server errors.

## Proposal

- Proposal tokens are cryptographically random; only SHA-256 hashes are stored.
- Sending rotates the public token hash and uses the canonical HTTPS application origin.
- Expiry and proposal state are checked before acceptance.
- Acceptance is bound to the recipient email used for proposal delivery.
- Acceptance claims the proposal with a conditional update and creates the invoice in the same transaction.
- A proposal can produce only one invoice; repeated acceptance returns the existing invoice state.

## Invoice and payment

- Invoice schema fields represent proposal linkage, customer email, payment access, paid timestamp and due timestamp.
- Raw invoice creation supplies the required `updatedAt` timestamp.
- Paystack checkout initialization is rate-limited, requires the invoice payment-access flag and a bounded idempotency key, and uses the server-side secret, a new Paystack-compatible reference per attempt and a strict trusted checkout host.
- Payment attempts persist their authorization URL and are unique by invoice/idempotency key; a partial unique index permits only one active attempt per invoice. A failed attempt can be retried with a new key and new provider reference. Initialization attempts that never obtain a checkout URL are released after a two-minute timeout; legacy pending attempts without a stored URL fail closed for manual reconciliation.
- The callback page polls the internal payment record. A browser redirect is never treated as proof of payment; only the signed webhook changes invoice/payment fulfillment state.
- Webhooks verify the Paystack HMAC-SHA512 signature before parsing or processing, then resolve each event through its unique payment-attempt reference (with a legacy invoice-reference fallback).
- A late second successful charge after an invoice is already paid/refunded is recorded as a reconciliation exception and emits an operations outbox event; it never creates a second entitlement or engagement.
- Webhook events are idempotent; invoice amount/currency are compared with the provider payload before settlement.
- Payment, invoice, entitlement, engagement and onboarding changes are transactional; outbox events handle downstream delivery.
- Refund webhook handling is present. Live provider settlement/refund and reconciliation acceptance must be evidenced separately.

## Security boundaries

- Public endpoints use request-size limits and rate limits.
- Public proposal/payment links are bearer capabilities and must remain confidential.
- Secrets are server-side only.
- Customer email and other PII are not included in growth-event properties.
- Commercial state changes use conditional writes and audit records.
- A proposal token is not a substitute for identity on the authenticated customer portal.

## Verification evidence and remaining acceptance

Source-level controls and unit tests do not prove a live commercial lifecycle. Before M1 can be certified complete, retain evidence for:

1. Assessment intake and concurrent duplicate submission.
2. Qualified and disqualified booking paths.
3. Same-slot concurrency and booking idempotency replay/mismatch.
4. Proposal send, recipient-bound acceptance, expiry and concurrent acceptance.
5. Invoice creation and payment-token lifecycle.
6. Paystack sandbox initialization, signed webhook success/failure/refund and duplicate replay.
7. Amount/currency mismatch reconciliation.
8. Engagement, entitlement and onboarding fulfillment.
9. Provider outage, retry, outbox recovery and audit completeness.

Do not mark M1 commercially accepted until those tests have current environment evidence and an authorized owner signs off.
