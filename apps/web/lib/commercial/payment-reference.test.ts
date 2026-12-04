import { describe, expect, it } from "vitest";
import { formatPaymentReference } from "./payment-reference";

describe("Paystack transaction references", () => {
  it("uses only characters supported by Paystack references", () => {
    const reference = formatPaymentReference("cm123abc456", "12345678-1234-1234-1234-123456789012");
    expect(reference).toBe("tl-cm123abc456-1234567812341234");
    expect(reference).toMatch(/^[A-Za-z0-9.-=]+$/);
  });

  it("rejects unsafe invoice identifiers", () => {
    expect(() => formatPaymentReference("invoice_id", "12345678-1234-1234-1234-123456789012")).toThrow("invalid_invoice_reference_id");
  });
});
