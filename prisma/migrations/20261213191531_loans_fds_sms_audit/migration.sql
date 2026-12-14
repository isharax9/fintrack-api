-- CreateEnum
CREATE TYPE "LoanType" AS ENUM ('BORROWED', 'LENT');

-- CreateEnum
CREATE TYPE "LoanInterestType" AS ENUM ('REDUCING', 'FLAT');

-- CreateEnum
CREATE TYPE "LoanStatus" AS ENUM ('ACTIVE', 'PAID_OFF', 'OVERDUE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FdCompoundingFrequency" AS ENUM ('MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'MATURITY');

-- CreateEnum
CREATE TYPE "FdStatus" AS ENUM ('ACTIVE', 'MATURED', 'WITHDRAWN_EARLY', 'CLOSED');

-- CreateEnum
CREATE TYPE "SmsAuditStatus" AS ENUM ('PENDING', 'APPROVED', 'EDITED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SmsParseSource" AS ENUM ('ALGORITHM', 'GEMINI', 'MANUAL');

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "emailVerificationCode" TEXT,
ADD COLUMN IF NOT EXISTS "emailVerificationExpiresAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "isEmailVerified" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Loan" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT,
    "name" TEXT NOT NULL,
    "counterparty" TEXT NOT NULL,
    "type" "LoanType" NOT NULL DEFAULT 'BORROWED',
    "principalAmount" DECIMAL(16,2) NOT NULL,
    "outstandingBalance" DECIMAL(16,2) NOT NULL,
    "interestRateAnnual" DECIMAL(6,3) NOT NULL,
    "interestType" "LoanInterestType" NOT NULL DEFAULT 'REDUCING',
    "tenureMonths" INTEGER NOT NULL,
    "emiAmount" DECIMAL(16,2) NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "nextDueDate" TIMESTAMP(3),
    "status" "LoanStatus" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Loan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoanPayment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "transactionId" TEXT,
    "amount" DECIMAL(16,2) NOT NULL,
    "principalPortion" DECIMAL(16,2) NOT NULL,
    "interestPortion" DECIMAL(16,2) NOT NULL,
    "paymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoanPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FixedDeposit" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT,
    "institution" TEXT NOT NULL,
    "certificateNumber" TEXT,
    "principalAmount" DECIMAL(16,2) NOT NULL,
    "interestRateAnnual" DECIMAL(6,3) NOT NULL,
    "compoundingFrequency" "FdCompoundingFrequency" NOT NULL DEFAULT 'QUARTERLY',
    "tenureMonths" INTEGER NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "maturityDate" TIMESTAMP(3) NOT NULL,
    "expectedMaturityAmount" DECIMAL(16,2) NOT NULL,
    "actualPayoutAmount" DECIMAL(16,2),
    "penaltyRate" DECIMAL(6,3),
    "autoRenew" BOOLEAN NOT NULL DEFAULT false,
    "status" "FdStatus" NOT NULL DEFAULT 'ACTIVE',
    "closedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FixedDeposit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmsAuditItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "rawMessage" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "dedupeHash" TEXT NOT NULL,
    "deviceMessageId" TEXT,
    "status" "SmsAuditStatus" NOT NULL DEFAULT 'PENDING',
    "parseSource" "SmsParseSource" NOT NULL DEFAULT 'ALGORITHM',
    "confidence" DECIMAL(4,2) NOT NULL DEFAULT 0,
    "title" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "type" "TransactionType" NOT NULL DEFAULT 'EXPENSE',
    "categoryId" TEXT,
    "accountId" TEXT,
    "transactionDate" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "merchant" TEXT,
    "bankReference" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'LKR',
    "postedTransactionId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmsAuditItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Loan_userId_status_idx" ON "Loan"("userId", "status");

-- CreateIndex
CREATE INDEX "Loan_userId_nextDueDate_idx" ON "Loan"("userId", "nextDueDate");

-- CreateIndex
CREATE UNIQUE INDEX "LoanPayment_transactionId_key" ON "LoanPayment"("transactionId");

-- CreateIndex
CREATE INDEX "LoanPayment_loanId_paymentDate_idx" ON "LoanPayment"("loanId", "paymentDate");

-- CreateIndex
CREATE INDEX "LoanPayment_userId_paymentDate_idx" ON "LoanPayment"("userId", "paymentDate");

-- CreateIndex
CREATE INDEX "FixedDeposit_userId_status_idx" ON "FixedDeposit"("userId", "status");

-- CreateIndex
CREATE INDEX "FixedDeposit_userId_maturityDate_idx" ON "FixedDeposit"("userId", "maturityDate");

-- CreateIndex
CREATE UNIQUE INDEX "SmsAuditItem_postedTransactionId_key" ON "SmsAuditItem"("postedTransactionId");

-- CreateIndex
CREATE INDEX "SmsAuditItem_userId_status_receivedAt_idx" ON "SmsAuditItem"("userId", "status", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SmsAuditItem_userId_dedupeHash_key" ON "SmsAuditItem"("userId", "dedupeHash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Tag_userId_idx" ON "Tag"("userId");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Tag_userId_fkey'
  ) THEN
    ALTER TABLE "Tag" ADD CONSTRAINT "Tag_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- AddForeignKey
ALTER TABLE "Loan" ADD CONSTRAINT "Loan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Loan" ADD CONSTRAINT "Loan_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanPayment" ADD CONSTRAINT "LoanPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanPayment" ADD CONSTRAINT "LoanPayment_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "Loan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanPayment" ADD CONSTRAINT "LoanPayment_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixedDeposit" ADD CONSTRAINT "FixedDeposit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixedDeposit" ADD CONSTRAINT "FixedDeposit_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsAuditItem" ADD CONSTRAINT "SmsAuditItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsAuditItem" ADD CONSTRAINT "SmsAuditItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsAuditItem" ADD CONSTRAINT "SmsAuditItem_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmsAuditItem" ADD CONSTRAINT "SmsAuditItem_postedTransactionId_fkey" FOREIGN KEY ("postedTransactionId") REFERENCES "Transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;
