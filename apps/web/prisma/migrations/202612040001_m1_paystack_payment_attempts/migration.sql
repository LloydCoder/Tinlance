DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Payment"
    WHERE "provider"='paystack' AND status IN ('CREATED','PENDING')
    GROUP BY "invoiceId" HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot enforce one active Paystack attempt per invoice: duplicate active attempts exist';
  END IF;
END $$;

ALTER TABLE "Payment"
  ADD COLUMN "idempotencyKey" TEXT,
  ADD COLUMN "authorizationUrl" TEXT;

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_idempotency_key_length_chk"
    CHECK ("idempotencyKey" IS NULL OR char_length("idempotencyKey") BETWEEN 16 AND 255),
  ADD CONSTRAINT "Payment_authorization_url_length_chk"
    CHECK ("authorizationUrl" IS NULL OR char_length("authorizationUrl") <= 2048);

CREATE UNIQUE INDEX "Payment_invoice_idempotency_key_unique"
  ON "Payment"("invoiceId","provider","idempotencyKey")
  WHERE "idempotencyKey" IS NOT NULL;

CREATE UNIQUE INDEX "Payment_one_active_attempt_per_invoice"
  ON "Payment"("invoiceId")
  WHERE "provider"='paystack' AND status IN ('CREATED','PENDING');
