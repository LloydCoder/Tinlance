"use client";

import { useEffect, useState } from "react";

type PaymentState = "checking" | "pending" | "paid" | "failed" | "refunded" | "unknown";

export default function PaymentStatus({ reference }: { reference: string }) {
  const [status, setStatus] = useState<PaymentState>("checking");
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    let active = true;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      attempts += 1;
      try {
        const response = await fetch(`/api/v1/billing/paystack/status?reference=${encodeURIComponent(reference)}`, { cache: "no-store" });
        const body = await response.json().catch(() => null) as { status?: PaymentState } | null;
        if (!active) return;
        if (response.ok && body?.status) {
          setStatus(body.status);
          if (["paid", "failed", "refunded", "unknown"].includes(body.status)) return;
        } else if (response.status === 404) {
          setStatus("unknown");
          return;
        } else {
          setStatus("pending");
        }
      } catch {
        if (active) setStatus("pending");
      }
      if (active && attempts < 11) timer = setTimeout(poll, 3000);
      else if (active) setTimedOut(true);
    }

    void poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [reference]);

  const copy: Record<PaymentState, string> = {
    checking: "Checking payment status…",
    pending: "Paystack is processing your payment. We are waiting for the signed payment confirmation.",
    paid: "Payment confirmed. Your invoice is paid and Tinlance will continue with engagement onboarding.",
    failed: "This payment attempt did not complete. Return to your secure invoice link to start a new attempt.",
    refunded: "This payment has been refunded. Contact Tinlance if you need assistance.",
    unknown: "We could not find this payment reference. Check the link or contact Tinlance.",
  };

  return (
    <main className="section-v2">
      <div className="container" style={{ paddingTop: "8rem", paddingBottom: "8rem", maxWidth: "720px" }}>
        <p className="kicker">TINLANCE / PAYMENT STATUS</p>
        <h1>{status === "paid" ? "Payment confirmed" : status === "failed" ? "Payment not completed" : "Confirming your payment"}</h1>
        <p className="mt-5 text-neutral-700" role="status" aria-live="polite">{copy[status]}</p>
        {timedOut && status === "pending" && <p className="mt-4 rounded-xl bg-neutral-50 p-4 text-sm">Confirmation is taking longer than expected. Do not submit another payment while this attempt is pending. You can close this page; the invoice will update when Paystack sends confirmation.</p>}
        <p className="mt-6 text-xs text-neutral-500">Reference: {reference}</p>
      </div>
    </main>
  );
}
