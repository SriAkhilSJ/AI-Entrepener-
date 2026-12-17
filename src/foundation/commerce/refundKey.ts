/**
 * Stable refund operation key rule: operation_key = "u6r-" + refundId is
 * exactly 40 chars and matches Razorpay's idempotency-key rule
 * `^[A-Za-z0-9_-]{10,}$` (no colon). The exact same key is persisted in DB and
 * sent in the X-Refund-Idempotency header and receipt body field.
 */
export const REFUND_OPERATION_KEY_RE = /^[A-Za-z0-9_-]{10,}$/;
