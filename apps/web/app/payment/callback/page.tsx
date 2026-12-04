import type { Metadata } from "next";
import PaymentStatus from "./payment-status";

export const metadata: Metadata = {
  title: "Payment status | Tinlance",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function PaymentCallbackPage({ searchParams }: { searchParams: Promise<{ reference?: string | string[] }> }) {
  const params = await searchParams;
  const reference = typeof params.reference === "string" ? params.reference : "";
  if (!reference || reference.length > 128 || !/^[A-Za-z0-9._=-]+$/.test(reference)) {
    return <main className="section-v2"><div className="container" style={{ paddingTop: "8rem", paddingBottom: "8rem", maxWidth: "720px" }}><p className="kicker">TINLANCE / PAYMENT STATUS</p><h1>Payment reference missing</h1><p className="mt-5">Return to your secure invoice link or contact Tinlance for assistance.</p></div></main>;
  }
  return <PaymentStatus reference={reference} />;
}
