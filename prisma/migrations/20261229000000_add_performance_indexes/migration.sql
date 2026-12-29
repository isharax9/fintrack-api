-- CreateIndex
CREATE INDEX IF NOT EXISTS "BudgetGoal_userId_year_month_idx" ON "BudgetGoal"("userId", "year", "month");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SavingsGoal_userId_idx" ON "SavingsGoal"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RefreshSession_expiresAt_idx" ON "RefreshSession"("expiresAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Loan_userId_type_status_idx" ON "Loan"("userId", "type", "status");
