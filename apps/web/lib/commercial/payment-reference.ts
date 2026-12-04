export function formatPaymentReference(invoiceId: string, nonce: string) {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(invoiceId)) throw new Error("invalid_invoice_reference_id");
  const suffix = nonce.replaceAll("-", "").slice(0, 16);
  if (!/^[A-Za-z0-9]{16}$/.test(suffix)) throw new Error("invalid_payment_reference_nonce");
  return `tl-${invoiceId}-${suffix}`;
}
