import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getRequestId } from "@/lib/security/request-id";
import { getClientIp } from "@/lib/security/client-ip";
import { enforcePublicRateLimit } from "@/lib/security/rate-limit";

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  const headers = { "cache-control": "no-store", "x-request-id": requestId };
  try {
    const limit = await enforcePublicRateLimit(`payment-status:${getClientIp(request)}`, "cheap");
    if (!limit.allowed) return NextResponse.json({ error: "rate_limited", requestId }, { status: 429, headers: { ...headers, "retry-after": String(limit.retryAfter ?? 30) } });
    const reference = new URL(request.url).searchParams.get("reference");
    if (!reference || reference.length > 128 || !/^[A-Za-z0-9._=-]+$/.test(reference)) return NextResponse.json({ error: "invalid_reference", requestId }, { status: 400, headers });
    const payments = await db.$queryRaw<Array<{ id: string; invoiceId: string; status: string }>>`
      SELECT id,"invoiceId",status FROM "Payment"
      WHERE provider='paystack' AND "providerReference"=${reference}
      LIMIT 1
    `;
    if (!payments[0]) return NextResponse.json({ error: "payment_not_found", requestId }, { status: 404, headers });
    const invoices = await db.$queryRaw<Array<{ status: string }>>`
      SELECT status FROM "Invoice" WHERE id=${payments[0].invoiceId} LIMIT 1
    `;
    const invoiceStatus = invoices[0]?.status ?? "unknown";
    let status: "paid" | "failed" | "refunded" | "pending" | "unknown" = "pending";
    if (payments[0].status === "SUCCEEDED" && invoiceStatus === "paid") status = "paid";
    else if (payments[0].status === "REFUNDED" || invoiceStatus === "refunded") status = "refunded";
    else if (payments[0].status === "FAILED" || invoiceStatus === "failed") status = "failed";
    else if (!invoices[0]) status = "unknown";
    return NextResponse.json({ status, requestId }, { headers });
  } catch (error) {
    console.error("paystack_status_lookup_failed", { requestId, errorClass: error instanceof Error ? error.constructor.name : "unknown" });
    return NextResponse.json({ error: "service_unavailable", requestId }, { status: 503, headers });
  }
}
