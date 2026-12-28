-- AlterTable
ALTER TABLE "Account" ADD COLUMN "brandKey" TEXT;

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN "brandKey" TEXT;

-- AlterTable
ALTER TABLE "RecurringTransaction" ADD COLUMN "brandKey" TEXT;

-- AlterTable
ALTER TABLE "Loan" ADD COLUMN "brandKey" TEXT;

-- AlterTable
ALTER TABLE "FixedDeposit" ADD COLUMN "brandKey" TEXT;

-- AlterTable
ALTER TABLE "SmsAuditItem" ADD COLUMN "brandKey" TEXT;
ALTER TABLE "SmsAuditItem" ADD COLUMN "senderBrandKey" TEXT;
