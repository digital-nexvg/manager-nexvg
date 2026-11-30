ALTER TABLE "payments"
ADD COLUMN "recurringContractId" TEXT,
ADD COLUMN "forecastStatus" TEXT,
ADD COLUMN "promotionalValue" DECIMAL(10,2),
ADD COLUMN "fixedValue" DECIMAL(10,2);

CREATE TABLE "recurring_contracts" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "startedAtMonth" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'needs_review',
    "requiresReview" BOOLEAN NOT NULL DEFAULT true,
    "suspendedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "recurring_contracts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "recurring_contract_rates" (
    "id" TEXT NOT NULL,
    "recurringContractId" TEXT NOT NULL,
    "effectiveFrom" TEXT NOT NULL,
    "fixedValue" DECIMAL(10,2) NOT NULL,
    "promotionalValue" DECIMAL(10,2) NOT NULL,
    "dueDay" INTEGER NOT NULL DEFAULT 1,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "recurring_contract_rates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "recurring_contracts_clientId_key" ON "recurring_contracts"("clientId");
CREATE INDEX "recurring_contracts_status_idx" ON "recurring_contracts"("status");
CREATE UNIQUE INDEX "recurring_contract_rates_recurringContractId_effectiveFrom_key"
ON "recurring_contract_rates"("recurringContractId", "effectiveFrom");
CREATE UNIQUE INDEX "payments_recurringContractId_month_key"
ON "payments"("recurringContractId", "month");

ALTER TABLE "recurring_contracts"
ADD CONSTRAINT "recurring_contracts_clientId_fkey"
FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "recurring_contract_rates"
ADD CONSTRAINT "recurring_contract_rates_recurringContractId_fkey"
FOREIGN KEY ("recurringContractId") REFERENCES "recurring_contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payments"
ADD CONSTRAINT "payments_recurringContractId_fkey"
FOREIGN KEY ("recurringContractId") REFERENCES "recurring_contracts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

WITH latest_monthly_payment AS (
    SELECT DISTINCT ON (payment."clientId")
        payment."clientId",
        payment."value",
        payment."month",
        payment."createdMonth",
        payment."dueDate",
        payment."reason"
    FROM "payments" AS payment
    WHERE payment."description" = 'Mensalidade'
    ORDER BY payment."clientId", payment."dueDate" DESC NULLS LAST, payment."createdAt" DESC
),
eligible_clients AS (
    SELECT
        client."id" AS "clientId",
        latest."value",
        latest."month",
        latest."createdMonth",
        latest."dueDate",
        latest."reason",
        COALESCE(
            NULLIF(latest."month", ''),
            TO_CHAR(latest."dueDate", 'YYYY-MM'),
            NULLIF(latest."createdMonth", ''),
            TO_CHAR(CURRENT_DATE, 'YYYY-MM')
        ) AS "effectiveFrom"
    FROM "clients" AS client
    JOIN latest_monthly_payment AS latest ON latest."clientId" = client."id"
    WHERE client."status" = 'active'
      AND NOT EXISTS (
          SELECT 1
          FROM "journey_steps" AS step
          WHERE step."clientId" = client."id"
            AND step."stepId" = 'cancelled'
            AND step."done" = true
      )
),
created_contracts AS (
    INSERT INTO "recurring_contracts" (
        "id", "clientId", "startedAtMonth", "status", "requiresReview", "createdAt", "updatedAt"
    )
    SELECT
        'legacy_' || md5(client."clientId" || clock_timestamp()::text),
        client."clientId",
        client."effectiveFrom",
        'needs_review',
        true,
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
    FROM eligible_clients AS client
    RETURNING "id", "clientId"
)
INSERT INTO "recurring_contract_rates" (
    "id", "recurringContractId", "effectiveFrom", "fixedValue", "promotionalValue", "dueDay", "reason", "createdAt"
)
SELECT
    'legacy_rate_' || md5(contract."id" || clock_timestamp()::text),
    contract."id",
    client."effectiveFrom",
    client."value",
    client."value",
    COALESCE(EXTRACT(DAY FROM client."dueDate")::INTEGER, 1),
    client."reason",
    CURRENT_TIMESTAMP
FROM created_contracts AS contract
JOIN eligible_clients AS client ON client."clientId" = contract."clientId";

UPDATE "payments"
SET "month" = COALESCE(NULLIF("month", ''), TO_CHAR("dueDate", 'YYYY-MM'), NULLIF("createdMonth", ''))
WHERE "description" = 'Mensalidade'
  AND ("month" IS NULL OR "month" = '');

UPDATE "payments"
SET "forecastStatus" = 'projection'
WHERE "description" = 'Mensalidade'
  AND "paid" = false
  AND COALESCE(NULLIF("month", ''), TO_CHAR("dueDate", 'YYYY-MM')) > TO_CHAR(CURRENT_DATE, 'YYYY-MM');
