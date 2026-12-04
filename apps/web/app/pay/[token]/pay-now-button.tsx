"use client";

import { useRef, useState } from "react";

type PaymentResponse = { authorizationUrl?: string; error?: string };

const errorMessages: Record<string, string> = {
  payment_attempt_initializing: "Your secure payment session is still being prepared. Try again in a moment.",
  payment_attempt_unavailable: "An earlier payment attempt needs reconciliation. Please contact Tinlance before retrying.",
  payment_attempt_failed: "This payment attempt failed. You can start a new attempt.",
  payment_initialization_failed: "Paystack could not start checkout. Please try again.",
  invoice_not_payable: "This invoice is no longer payable.",
};

export default function PayNowButton({ token }: { token: string }) {
  const idempotencyKeyRef = useRef<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");


  async function startPayment() {
    if (loading) return;
    const idempotencyKey = idempotencyKeyRef.current ?? crypto.randomUUID();
    idempotencyKeyRef.current = idempotencyKey;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/v1/billing/paystack/initialize", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ token }),
        cache: "no-store",
      });
      const body = await response.json().catch(() => null) as PaymentResponse | null;
      if (!response.ok || !body?.authorizationUrl) {
        if (["payment_attempt_failed", "payment_initialization_failed"].includes(body?.error ?? "")) idempotencyKeyRef.current = null;
        throw new Error(body?.error ?? "payment_initialization_failed");
      }
      const checkout = new URL(body.authorizationUrl);
      if (checkout.protocol !== "https:" || checkout.hostname !== "checkout.paystack.com") {
        throw new Error("untrusted_checkout_url");
      }
      window.location.assign(checkout.toString());
    } catch (cause) {
      setError(cause instanceof Error ? (errorMessages[cause.message] ?? cause.message.replaceAll("_", " ")) : "Payment initialization failed.");
      setLoading(false);
    }
  }

  return (
    <div className="mt-8">
      <button className="w-full rounded-xl bg-black px-5 py-3 font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60" type="button" disabled={loading} onClick={startPayment}>
        {loading ? "Preparing secure checkout…" : "Continue to secure Paystack checkout"}
      </button>
      {error && <p className="mt-4 text-sm text-red-700" role="alert">{error}</p>}
    </div>
  );
}
