export const bearerAuth = [{ bearerAuth: [] }];

const id = { type: 'string', minLength: 1 };
const dateTime = { type: 'string', format: 'date-time' };
const dateOrDateTime = {
  anyOf: [
    { type: 'string', format: 'date-time' },
    { type: 'string', format: 'date' },
    { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}' },
  ],
};
const nullableDateOrDateTime = {
  anyOf: [
    ...dateOrDateTime.anyOf,
    { type: 'null' },
  ],
};
const money = { type: 'number' };
const nullableString = { type: 'string', nullable: true };

export const idParam = {
  type: 'object',
  properties: { id },
  required: ['id'],
};

export const monthYearQuery = {
  type: 'object',
  properties: {
    month: { type: 'integer', minimum: 1, maximum: 12 },
    year: { type: 'integer', minimum: 2000, maximum: 2100 },
  },
  required: ['month', 'year'],
};

export const messageResponse = {
  type: 'object',
  properties: {
    message: { type: 'string' },
  },
  required: ['message'],
};

export const errorResponse = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        details: {},
      },
      required: ['code', 'message'],
    },
    requestId: { type: 'string' },
  },
  required: ['error', 'requestId'],
};

export const paginationMeta = {
  type: 'object',
  properties: {
    total: { type: 'number' },
    page: { type: 'number' },
    limit: { type: 'number' },
    totalPages: { type: 'number' },
  },
  required: ['total', 'page', 'limit', 'totalPages'],
};

export const paginated = (item: object) => ({
  type: 'object',
  properties: {
    data: { type: 'array', items: item },
    meta: paginationMeta,
  },
  required: ['data', 'meta'],
});

export const paginationQuery = {
  page: { type: 'integer', minimum: 1, default: 1 },
  limit: { type: 'integer', minimum: 1, maximum: 100 },
};

export const userResponse = {
  type: 'object',
  properties: {
    id,
    name: { type: 'string' },
    email: { type: 'string', format: 'email' },
    currency: { type: 'string', minLength: 3, maxLength: 3 },
    paydayDay: { type: 'integer' },
    paydayAmount: { type: 'number', nullable: true },
    householdEnabled: { type: 'boolean' },
    householdName: nullableString,
    createdAt: dateTime,
    updatedAt: dateTime,
  },
  required: ['id', 'name', 'email', 'currency', 'createdAt', 'updatedAt'],
};

export const notificationPreferencesResponse = {
  type: 'object',
  properties: {
    budgetAlerts: { type: 'boolean' },
    monthlyReports: { type: 'boolean' },
    billReminders: { type: 'boolean' },
    paydayReminders: { type: 'boolean' },
    weeklyDigest: { type: 'boolean' },
  },
  required: ['budgetAlerts', 'monthlyReports', 'billReminders', 'paydayReminders', 'weeklyDigest'],
};

export const notificationResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    type: {
      type: 'string',
      enum: ['BUDGET_ALERT', 'BILL_REMINDER', 'SAVINGS_MILESTONE', 'IMPORT_COMPLETE', 'MONTHLY_REPORT', 'SYSTEM'],
    },
    title: { type: 'string' },
    message: { type: 'string' },
    entityType: nullableString,
    entityId: nullableString,
    metadata: { nullable: true },
    readAt: { ...dateTime, nullable: true },
    createdAt: dateTime,
  },
  required: ['id', 'userId', 'type', 'title', 'message', 'createdAt'],
};

export const notificationCountResponse = {
  type: 'object',
  properties: {
    unreadCount: { type: 'integer' },
  },
  required: ['unreadCount'],
};

export const paginatedNotificationsResponse = {
  type: 'object',
  properties: {
    data: { type: 'array', items: notificationResponse },
    unreadCount: { type: 'integer' },
    meta: paginationMeta,
  },
  required: ['data', 'unreadCount', 'meta'],
};

export const updateNotificationPreferencesBody = {
  type: 'object',
  properties: {
    budgetAlerts: { type: 'boolean' },
    monthlyReports: { type: 'boolean' },
    billReminders: { type: 'boolean' },
    paydayReminders: { type: 'boolean' },
    weeklyDigest: { type: 'boolean' },
  },
  additionalProperties: false,
};

export const refreshSessionResponse = {
  type: 'object',
  properties: {
    id,
    userAgentHash: nullableString,
    ipHash: nullableString,
    expiresAt: dateTime,
    lastUsedAt: dateTime,
    createdAt: dateTime,
    current: { type: 'boolean' },
  },
  required: ['id', 'expiresAt', 'lastUsedAt', 'createdAt', 'current'],
};

export const accountResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    name: { type: 'string' },
    type: { type: 'string', enum: ['BANK', 'CASH', 'CREDIT', 'WALLET'] },
    balance: money,
    brandKey: nullableString,
    createdAt: dateTime,
    updatedAt: dateTime,
  },
  required: ['id', 'userId', 'name', 'type', 'balance', 'createdAt', 'updatedAt'],
};

export const categoryResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    name: { type: 'string' },
    color: { type: 'string' },
    icon: { type: 'string' },
    isDefault: { type: 'boolean' },
  },
  required: ['id', 'userId', 'name', 'color', 'icon', 'isDefault'],
};

export const tagResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    name: { type: 'string' },
  },
  required: ['id', 'userId', 'name'],
};

export const transactionResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    categoryId: id,
    accountId: { ...id, nullable: true },
    title: { type: 'string' },
    amount: money,
    type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
    date: dateTime,
    notes: nullableString,
    brandKey: nullableString,
    createdAt: dateTime,
    updatedAt: dateTime,
    account: { ...accountResponse, nullable: true },
    category: categoryResponse,
    tags: { type: 'array', items: tagResponse },
  },
  required: ['id', 'userId', 'categoryId', 'title', 'amount', 'type', 'date', 'createdAt', 'updatedAt'],
};

export const transferResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    fromAccountId: id,
    toAccountId: id,
    amount: money,
    date: dateTime,
    notes: nullableString,
    status: { type: 'string', enum: ['POSTED', 'REVERSED', 'REVERSAL'] },
    reversedAt: { ...dateTime, nullable: true },
    reversalOfId: { ...id, nullable: true },
    createdAt: dateTime,
    updatedAt: dateTime,
    fromAccount: accountResponse,
    toAccount: accountResponse,
    reversal: {
      type: 'object',
      nullable: true,
      properties: {
        id,
        date: dateTime,
        amount: money,
        status: { type: 'string', enum: ['POSTED', 'REVERSED', 'REVERSAL'] },
        notes: nullableString,
      },
      required: ['id', 'date', 'amount', 'status'],
    },
    reversalOf: {
      type: 'object',
      nullable: true,
      properties: {
        id,
        date: dateTime,
        amount: money,
        status: { type: 'string', enum: ['POSTED', 'REVERSED', 'REVERSAL'] },
        notes: nullableString,
      },
      required: ['id', 'date', 'amount', 'status'],
    },
  },
  required: ['id', 'userId', 'fromAccountId', 'toAccountId', 'amount', 'date', 'status', 'createdAt', 'updatedAt'],
};

export const budgetGoalResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    categoryId: id,
    limitAmount: money,
    month: { type: 'integer' },
    year: { type: 'integer' },
    createdAt: dateTime,
    category: categoryResponse,
  },
  required: ['id', 'userId', 'categoryId', 'limitAmount', 'month', 'year', 'createdAt'],
};

export const savingsBucketResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    balance: money,
    createdAt: dateTime,
    updatedAt: dateTime,
  },
  required: ['id', 'userId', 'balance', 'createdAt', 'updatedAt'],
};

export const savingsGoalResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    name: { type: 'string' },
    targetAmount: { type: 'number', nullable: true },
    currentAmount: money,
    deadline: { type: 'string', format: 'date-time', nullable: true },
    createdAt: dateTime,
    updatedAt: dateTime,
  },
  required: ['id', 'userId', 'name', 'currentAmount', 'createdAt', 'updatedAt'],
};

export const recurringResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    accountId: id,
    categoryId: id,
    title: { type: 'string' },
    amount: money,
    type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
    frequency: { type: 'string', enum: ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'YEARLY'] },
    nextDate: dateTime,
    notes: nullableString,
    isActive: { type: 'boolean' },
    createdAt: dateTime,
    updatedAt: dateTime,
    account: accountResponse,
    category: categoryResponse,
  },
  required: [
    'id',
    'userId',
    'accountId',
    'categoryId',
    'title',
    'amount',
    'type',
    'frequency',
    'nextDate',
    'isActive',
    'createdAt',
    'updatedAt',
  ],
};

export const recurringExecutionResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    recurringId: id,
    transactionId: { ...id, nullable: true },
    categoryId: { ...id, nullable: true },
    scheduledFor: dateTime,
    executedAt: dateTime,
    status: { type: 'string', enum: ['SUCCESS', 'SKIPPED', 'FAILED'] },
    trigger: { type: 'string', enum: ['AUTO', 'RUN_NOW', 'SKIP'] },
    message: nullableString,
    createdAt: dateTime,
    transaction: { ...transactionResponse, nullable: true },
    category: { ...categoryResponse, nullable: true },
  },
  required: ['id', 'userId', 'recurringId', 'scheduledFor', 'executedAt', 'status', 'trigger', 'createdAt'],
};

export const auditLogResponse = {
  type: 'object',
  properties: {
    id,
    userId: { ...id, nullable: true },
    action: { type: 'string' },
    entityType: { type: 'string' },
    entityId: nullableString,
    requestId: nullableString,
    ipHash: nullableString,
    userAgentHash: nullableString,
    metadata: { nullable: true },
    createdAt: dateTime,
  },
  required: ['id', 'action', 'entityType', 'createdAt'],
};

export const healthResponse = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ok'] },
    timestamp: dateTime,
    uptime: { type: 'number' },
    requestId: { type: 'string' },
  },
  required: ['status', 'timestamp', 'uptime', 'requestId'],
};

const readinessCheck = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ok', 'error', 'skipped'] },
    latencyMs: { type: 'number' },
    message: { type: 'string' },
  },
  required: ['status'],
};

export const readinessResponse = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ready', 'not_ready'] },
    timestamp: dateTime,
    uptime: { type: 'number' },
    requestId: { type: 'string' },
    checks: {
      type: 'object',
      properties: {
        database: readinessCheck,
        redis: readinessCheck,
      },
      required: ['database', 'redis'],
    },
  },
  required: ['status', 'timestamp', 'uptime', 'requestId', 'checks'],
};

export const createAccountBody = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1 },
    type: { type: 'string', enum: ['BANK', 'CASH', 'CREDIT', 'WALLET'] },
    balance: { type: 'number', default: 0 },
  },
  required: ['name', 'type'],
};

export const updateAccountBody = { ...createAccountBody, required: [] };

export const categoryBody = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1 },
    color: { type: 'string', minLength: 4 },
    icon: { type: 'string', minLength: 1 },
  },
  required: ['name', 'color', 'icon'],
};

export const updateCategoryBody = { ...categoryBody, required: [] };

export const tagBody = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 40 },
  },
  required: ['name'],
};

export const updateTagBody = { ...tagBody, required: [] };

export const createTransactionBody = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1 },
    amount: { type: 'number', exclusiveMinimum: 0 },
    type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
    categoryId: id,
    date: dateOrDateTime,
    notes: { type: 'string' },
    accountId: id,
    tagIds: { type: 'array', items: id },
  },
  required: ['title', 'amount', 'type', 'categoryId', 'date'],
};

export const updateTransactionBody = {
  ...createTransactionBody,
  properties: {
    ...createTransactionBody.properties,
    accountId: { ...id, nullable: true },
  },
  required: [],
};

export const transactionQuery = {
  type: 'object',
  properties: {
    search: { type: 'string', minLength: 1, maxLength: 120 },
    type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
    categoryId: id,
    accountId: id,
    tagId: id,
    from: dateTime,
    to: dateTime,
    ...paginationQuery,
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
  },
};

export const transactionExportQuery = {
  type: 'object',
  properties: {
    search: { type: 'string', minLength: 1, maxLength: 120 },
    type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
    categoryId: id,
    accountId: id,
    tagId: id,
    from: dateTime,
    to: dateTime,
  },
};

const importRowResponse = {
  type: 'object',
  properties: {
    rowNumber: { type: 'integer' },
    status: { type: 'string', enum: ['valid', 'error', 'duplicate', 'imported', 'skipped'] },
    errors: { type: 'array', items: { type: 'string' } },
    data: {
      type: 'object',
      nullable: true,
      properties: {
        title: { type: 'string' },
        amount: money,
        type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
        date: dateTime,
        categoryId: id,
        accountId: id,
        notes: { type: 'string' },
        tagIds: { type: 'array', items: id },
      },
    },
  },
  required: ['rowNumber', 'status', 'errors'],
};

export const importTransactionsResponse = {
  type: 'object',
  properties: {
    dryRun: { type: 'boolean' },
    totalRows: { type: 'integer' },
    validRows: { type: 'integer' },
    errorRows: { type: 'integer' },
    duplicateRows: { type: 'integer' },
    importedRows: { type: 'integer' },
    skippedRows: { type: 'integer' },
    rows: { type: 'array', items: importRowResponse },
  },
  required: ['dryRun', 'totalRows', 'validRows', 'errorRows', 'duplicateRows', 'importedRows', 'skippedRows', 'rows'],
};

export const createTransferBody = {
  type: 'object',
  properties: {
    fromAccountId: id,
    toAccountId: id,
    amount: { type: 'number', exclusiveMinimum: 0 },
    date: dateTime,
    notes: { type: 'string' },
  },
  required: ['fromAccountId', 'toAccountId', 'amount'],
};

export const transferQuery = {
  type: 'object',
  properties: {
    accountId: id,
    fromAccountId: id,
    toAccountId: id,
    status: { type: 'string', enum: ['POSTED', 'REVERSED', 'REVERSAL'] },
    from: dateTime,
    to: dateTime,
    ...paginationQuery,
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
  },
};

export const reverseTransferBody = {
  type: 'object',
  properties: {
    notes: { type: 'string', maxLength: 500 },
  },
  additionalProperties: false,
};

export const createBudgetGoalBody = {
  type: 'object',
  properties: {
    categoryId: id,
    limitAmount: { type: 'number', exclusiveMinimum: 0 },
    month: { type: 'integer', minimum: 1, maximum: 12 },
    year: { type: 'integer', minimum: 2000, maximum: 2100 },
  },
  required: ['categoryId', 'limitAmount', 'month', 'year'],
};

export const updateBudgetGoalBody = {
  type: 'object',
  properties: {
    limitAmount: { type: 'number', exclusiveMinimum: 0 },
  },
  required: ['limitAmount'],
};

export const createSavingsGoalBody = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1 },
    targetAmount: { type: 'number', exclusiveMinimum: 0 },
    deadline: dateTime,
  },
  required: ['name'],
};

export const updateSavingsGoalBody = { ...createSavingsGoalBody, required: [] };

export const allocateFundsBody = {
  type: 'object',
  properties: {
    amount: { type: 'number', exclusiveMinimum: 0 },
  },
  required: ['amount'],
};

export const bucketAdjustmentBody = {
  type: 'object',
  properties: {
    amount: { type: 'number', exclusiveMinimum: 0 },
    note: { type: 'string', maxLength: 240 },
  },
  required: ['amount'],
};

export const createRecurringBody = {
  type: 'object',
  properties: {
    accountId: id,
    title: { type: 'string', minLength: 1 },
    amount: { type: 'number', exclusiveMinimum: 0 },
    type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
    categoryId: id,
    frequency: { type: 'string', enum: ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'YEARLY'] },
    nextDate: dateTime,
    notes: { type: 'string' },
    isActive: { type: 'boolean', default: true },
  },
  required: ['accountId', 'title', 'amount', 'type', 'categoryId', 'frequency', 'nextDate'],
};

export const updateRecurringBody = { ...createRecurringBody, required: [] };

export const recurringQuery = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
    accountId: id,
    categoryId: id,
    isActive: { type: 'boolean' },
    ...paginationQuery,
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
  },
};

export const recurringExecutionQuery = {
  type: 'object',
  properties: {
    ...paginationQuery,
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
  },
};

export const auditQuery = {
  type: 'object',
  properties: {
    action: { type: 'string' },
    entityType: { type: 'string' },
    ...paginationQuery,
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
  },
};

export const updateUserBody = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 2 },
    currency: { type: 'string', minLength: 3, maxLength: 3 },
    paydayDay: { type: 'integer', minimum: 1, maximum: 31 },
    paydayAmount: { type: 'number', nullable: true },
    householdEnabled: { type: 'boolean' },
    householdName: nullableString,
  },
};

export const reportSummaryResponse = {
  type: 'object',
  properties: {
    totalIncome: money,
    totalExpense: money,
    netCashFlow: money,
    cashFlowRate: { type: 'number' },
    netSavings: money,
    savingsRate: { type: 'number' },
  },
  required: ['totalIncome', 'totalExpense', 'netCashFlow', 'cashFlowRate', 'netSavings', 'savingsRate'],
};

export const categoryReportResponse = {
  type: 'object',
  properties: {
    categoryId: id,
    categoryName: { type: 'string' },
    color: { type: 'string' },
    icon: { type: 'string' },
    amount: money,
  },
  required: ['categoryId', 'categoryName', 'color', 'icon', 'amount'],
};

export const categoryFlowResponse = {
  type: 'object',
  properties: {
    categoryId: id,
    categoryName: { type: 'string' },
    color: { type: 'string' },
    icon: { type: 'string' },
    incomeAmount: money,
    expenseAmount: money,
    netAmount: money,
  },
  required: ['categoryId', 'categoryName', 'color', 'icon', 'incomeAmount', 'expenseAmount', 'netAmount'],
};

export const trendResponse = {
  type: 'object',
  properties: {
    month: { type: 'string' },
    income: money,
    expense: money,
  },
  required: ['month', 'income', 'expense'],
};

// ─── Bill Scan ────────────────────────────────────────────────────────────────

export const billReceiptItemResponse = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    quantity: { type: 'number' },
    unitPrice: { type: 'number', nullable: true },
    totalPrice: money,
  },
  required: ['name', 'quantity', 'totalPrice'],
};

export const billScanResponse = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    merchant: { type: 'string' },
    amount: money,
    type: { type: 'string', enum: ['EXPENSE'] },
    categoryId: { type: 'string' },
    categoryName: { type: 'string' },
    categoryColor: { type: 'string' },
    categoryIcon: { type: 'string' },
    accountId: nullableString,
    accountName: nullableString,
    date: { type: 'string' },
    currency: { type: 'string' },
    items: { type: 'array', items: billReceiptItemResponse },
    subtotal: { type: 'number', nullable: true },
    tax: { type: 'number', nullable: true },
    discount: { type: 'number', nullable: true },
    notes: { type: 'string' },
    rawText: { type: 'string' },
    source: { type: 'string', enum: ['gemini', 'algorithm'] },
    confidence: { type: 'number' },
  },
  required: [
    'title',
    'merchant',
    'amount',
    'type',
    'categoryId',
    'categoryName',
    'categoryColor',
    'categoryIcon',
    'date',
    'currency',
    'items',
    'notes',
    'rawText',
    'source',
    'confidence',
  ],
};

// ─── Loans ────────────────────────────────────────────────────────────────────

export const loanPaymentResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    loanId: id,
    transactionId: { ...id, nullable: true },
    amount: money,
    principalPortion: money,
    interestPortion: money,
    paymentDate: dateTime,
    notes: nullableString,
    createdAt: dateTime,
  },
  required: [
    'id',
    'userId',
    'loanId',
    'amount',
    'principalPortion',
    'interestPortion',
    'paymentDate',
    'createdAt',
  ],
};

export const loanResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    accountId: { ...id, nullable: true },
    name: { type: 'string' },
    counterparty: { type: 'string' },
    type: { type: 'string', enum: ['BORROWED', 'LENT'] },
    principalAmount: money,
    outstandingBalance: money,
    interestRateAnnual: { type: 'number' },
    interestType: { type: 'string', enum: ['REDUCING', 'FLAT'] },
    tenureMonths: { type: 'integer' },
    emiAmount: money,
    startDate: dateTime,
    nextDueDate: { ...dateTime, nullable: true },
    status: { type: 'string', enum: ['ACTIVE', 'PAID_OFF', 'OVERDUE', 'CANCELLED'] },
    notes: nullableString,
    brandKey: nullableString,
    createdAt: dateTime,
    updatedAt: dateTime,
    account: { ...accountResponse, nullable: true },
    payments: { type: 'array', items: loanPaymentResponse },
    _count: {
      type: 'object',
      properties: {
        payments: { type: 'integer' },
      },
    },
  },
  required: [
    'id',
    'userId',
    'name',
    'counterparty',
    'type',
    'principalAmount',
    'outstandingBalance',
    'interestRateAnnual',
    'interestType',
    'tenureMonths',
    'emiAmount',
    'startDate',
    'status',
    'createdAt',
    'updatedAt',
  ],
};

export const loanListResponse = {
  type: 'object',
  properties: {
    data: { type: 'array', items: loanResponse },
    meta: paginationMeta,
    summary: {
      type: 'object',
      properties: {
        totalBorrowedOutstanding: money,
        totalLentOutstanding: money,
        activeCount: { type: 'integer' },
        nextDuePayment: {
          type: 'object',
          nullable: true,
          properties: {
            loanId: id,
            name: { type: 'string' },
            counterparty: { type: 'string' },
            type: { type: 'string', enum: ['BORROWED', 'LENT'] },
            emiAmount: money,
            nextDueDate: dateTime,
          },
          required: ['loanId', 'name', 'counterparty', 'type', 'emiAmount', 'nextDueDate'],
        },
      },
      required: ['totalBorrowedOutstanding', 'totalLentOutstanding', 'activeCount', 'nextDuePayment'],
    },
  },
  required: ['data', 'meta', 'summary'],
};

export const loanScheduleResponse = {
  type: 'object',
  properties: {
    loanId: id,
    emiAmount: money,
    interestType: { type: 'string', enum: ['REDUCING', 'FLAT'] },
    schedule: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          installmentNumber: { type: 'integer' },
          dueDate: dateTime,
          emiAmount: money,
          principalComponent: money,
          interestComponent: money,
          remainingBalance: money,
          isPaid: { type: 'boolean' },
        },
        required: [
          'installmentNumber',
          'dueDate',
          'emiAmount',
          'principalComponent',
          'interestComponent',
          'remainingBalance',
          'isPaid',
        ],
      },
    },
  },
  required: ['loanId', 'emiAmount', 'interestType', 'schedule'],
};

export const loanPaymentResultResponse = {
  type: 'object',
  properties: {
    loan: loanResponse,
    payment: loanPaymentResponse,
    transaction: { ...transactionResponse, nullable: true },
  },
  required: ['loan', 'payment', 'transaction'],
};

export const createLoanBody = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    counterparty: { type: 'string', minLength: 1, maxLength: 120 },
    type: { type: 'string', enum: ['BORROWED', 'LENT'], default: 'BORROWED' },
    principalAmount: { type: 'number', exclusiveMinimum: 0 },
    interestRateAnnual: { type: 'number', minimum: 0, maximum: 200 },
    interestType: { type: 'string', enum: ['REDUCING', 'FLAT'], default: 'REDUCING' },
    tenureMonths: { type: 'integer', minimum: 1, maximum: 600 },
    startDate: dateOrDateTime,
    nextDueDate: dateOrDateTime,
    accountId: id,
    categoryId: id,
    recordDisbursement: { type: 'boolean', default: false },
    notes: { type: 'string', maxLength: 500 },
  },
  required: ['name', 'counterparty', 'principalAmount', 'interestRateAnnual', 'tenureMonths', 'startDate'],
};

export const updateLoanBody = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    counterparty: { type: 'string', minLength: 1, maxLength: 120 },
    nextDueDate: nullableDateOrDateTime,
    notes: { type: 'string', maxLength: 500, nullable: true },
    status: { type: 'string', enum: ['ACTIVE', 'PAID_OFF', 'OVERDUE', 'CANCELLED'] },
    accountId: { ...id, nullable: true },
  },
};

export const recordLoanPaymentBody = {
  type: 'object',
  properties: {
    amount: { type: 'number', exclusiveMinimum: 0 },
    paymentDate: dateOrDateTime,
    postTransaction: { type: 'boolean', default: false },
    accountId: id,
    categoryId: id,
    notes: { type: 'string', maxLength: 500 },
  },
  required: ['amount'],
};

export const loanQuery = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ACTIVE', 'PAID_OFF', 'OVERDUE', 'CANCELLED'] },
    type: { type: 'string', enum: ['BORROWED', 'LENT'] },
    ...paginationQuery,
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
  },
};

// ─── Fixed Deposits ───────────────────────────────────────────────────────────

export const fixedDepositResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    accountId: { ...id, nullable: true },
    institution: { type: 'string' },
    certificateNumber: nullableString,
    principalAmount: money,
    interestRateAnnual: { type: 'number' },
    compoundingFrequency: {
      type: 'string',
      enum: ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'MATURITY'],
    },
    tenureMonths: { type: 'integer' },
    startDate: dateTime,
    maturityDate: dateTime,
    expectedMaturityAmount: money,
    actualPayoutAmount: { type: 'number', nullable: true },
    penaltyRate: { type: 'number', nullable: true },
    autoRenew: { type: 'boolean' },
    status: { type: 'string', enum: ['ACTIVE', 'MATURED', 'WITHDRAWN_EARLY', 'CLOSED'] },
    closedAt: { ...dateTime, nullable: true },
    notes: nullableString,
    brandKey: nullableString,
    createdAt: dateTime,
    updatedAt: dateTime,
    account: { ...accountResponse, nullable: true },
    daysRemaining: { type: 'integer' },
    elapsedDays: { type: 'integer' },
    accruedValueToday: money,
    accruedInterestToday: money,
  },
  required: [
    'id',
    'userId',
    'institution',
    'principalAmount',
    'interestRateAnnual',
    'compoundingFrequency',
    'tenureMonths',
    'startDate',
    'maturityDate',
    'expectedMaturityAmount',
    'autoRenew',
    'status',
    'createdAt',
    'updatedAt',
    'daysRemaining',
    'elapsedDays',
    'accruedValueToday',
    'accruedInterestToday',
  ],
};

export const fixedDepositListResponse = {
  type: 'object',
  properties: {
    data: { type: 'array', items: fixedDepositResponse },
    meta: paginationMeta,
    summary: {
      type: 'object',
      properties: {
        totalPrincipalActive: money,
        totalExpectedMaturityActive: money,
        totalAccruedValue: money,
        activeCount: { type: 'integer' },
        maturingSoonCount: { type: 'integer' },
      },
      required: [
        'totalPrincipalActive',
        'totalExpectedMaturityActive',
        'totalAccruedValue',
        'activeCount',
        'maturingSoonCount',
      ],
    },
  },
  required: ['data', 'meta', 'summary'],
};

export const fixedDepositWithdrawResultResponse = {
  type: 'object',
  properties: {
    fixedDeposit: fixedDepositResponse,
    transaction: { ...transactionResponse, nullable: true },
  },
  required: ['fixedDeposit', 'transaction'],
};

export const createFixedDepositBody = {
  type: 'object',
  properties: {
    institution: { type: 'string', minLength: 1, maxLength: 120 },
    certificateNumber: { type: 'string', maxLength: 80 },
    principalAmount: { type: 'number', exclusiveMinimum: 0 },
    interestRateAnnual: { type: 'number', minimum: 0, maximum: 100 },
    compoundingFrequency: {
      type: 'string',
      enum: ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'MATURITY'],
      default: 'QUARTERLY',
    },
    tenureMonths: { type: 'integer', minimum: 1, maximum: 600 },
    startDate: dateOrDateTime,
    accountId: id,
    categoryId: id,
    deductFromAccount: { type: 'boolean', default: false },
    penaltyRate: { type: 'number', minimum: 0, maximum: 50 },
    autoRenew: { type: 'boolean', default: false },
    notes: { type: 'string', maxLength: 500 },
  },
  required: ['institution', 'principalAmount', 'interestRateAnnual', 'tenureMonths', 'startDate'],
};

export const updateFixedDepositBody = {
  type: 'object',
  properties: {
    institution: { type: 'string', minLength: 1, maxLength: 120 },
    certificateNumber: { type: 'string', maxLength: 80, nullable: true },
    interestRateAnnual: { type: 'number', minimum: 0, maximum: 100 },
    compoundingFrequency: {
      type: 'string',
      enum: ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'MATURITY'],
    },
    tenureMonths: { type: 'integer', minimum: 1, maximum: 600 },
    startDate: dateOrDateTime,
    penaltyRate: { type: 'number', minimum: 0, maximum: 50, nullable: true },
    autoRenew: { type: 'boolean' },
    notes: { type: 'string', maxLength: 500, nullable: true },
  },
};

export const withdrawFixedDepositBody = {
  type: 'object',
  properties: {
    withdrawalDate: dateOrDateTime,
    actualPayoutAmount: { type: 'number', exclusiveMinimum: 0 },
    creditAccount: { type: 'boolean', default: false },
    accountId: id,
    categoryId: id,
    notes: { type: 'string', maxLength: 500 },
  },
};

export const fixedDepositQuery = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ACTIVE', 'MATURED', 'WITHDRAWN_EARLY', 'CLOSED'] },
    ...paginationQuery,
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
  },
};

// ─── SMS Audit Queue ──────────────────────────────────────────────────────────

export const smsAuditItemResponse = {
  type: 'object',
  properties: {
    id,
    userId: id,
    sender: { type: 'string' },
    rawMessage: { type: 'string' },
    receivedAt: dateTime,
    dedupeHash: { type: 'string' },
    deviceMessageId: nullableString,
    status: { type: 'string', enum: ['PENDING', 'APPROVED', 'EDITED', 'REJECTED'] },
    parseSource: { type: 'string', enum: ['ALGORITHM', 'GEMINI', 'MANUAL'] },
    confidence: { type: 'number' },
    title: { type: 'string' },
    amount: money,
    type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
    categoryId: { ...id, nullable: true },
    accountId: { ...id, nullable: true },
    transactionDate: dateTime,
    notes: nullableString,
    merchant: nullableString,
    bankReference: nullableString,
    currency: { type: 'string' },
    brandKey: nullableString,
    senderBrandKey: nullableString,
    postedTransactionId: { ...id, nullable: true },
    reviewedAt: { ...dateTime, nullable: true },
    rejectionReason: nullableString,
    createdAt: dateTime,
    updatedAt: dateTime,
    category: { ...categoryResponse, nullable: true },
    account: { ...accountResponse, nullable: true },
    postedTransaction: { ...transactionResponse, nullable: true },
  },
  required: [
    'id',
    'userId',
    'sender',
    'rawMessage',
    'receivedAt',
    'dedupeHash',
    'status',
    'parseSource',
    'confidence',
    'title',
    'amount',
    'type',
    'transactionDate',
    'currency',
    'createdAt',
    'updatedAt',
  ],
};

export const smsAuditListResponse = {
  type: 'object',
  properties: {
    data: { type: 'array', items: smsAuditItemResponse },
    meta: paginationMeta,
    counts: {
      type: 'object',
      properties: {
        pending: { type: 'integer' },
        approved: { type: 'integer' },
        edited: { type: 'integer' },
        rejected: { type: 'integer' },
      },
      required: ['pending', 'approved', 'edited', 'rejected'],
    },
  },
  required: ['data', 'meta', 'counts'],
};

export const ingestSmsBody = {
  type: 'object',
  properties: {
    sender: { type: 'string', minLength: 1, maxLength: 80 },
    rawMessage: { type: 'string', minLength: 1, maxLength: 2000 },
    receivedAt: dateOrDateTime,
    deviceMessageId: { type: 'string', maxLength: 120 },
    accountId: id,
    autoPost: { type: 'boolean' },
  },
  required: ['sender', 'rawMessage'],
};

export const ingestSmsBatchBody = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      minItems: 1,
      maxItems: 25,
      items: ingestSmsBody,
    },
    autoPost: { type: 'boolean' },
  },
  required: ['items'],
};

export const ingestSmsResponse = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['QUEUED', 'AUTO_POSTED', 'DUPLICATE', 'IGNORED'] },
    reason: nullableString,
    transactionId: nullableString,
    item: { ...smsAuditItemResponse, nullable: true },
  },
  required: ['status', 'item'],
};

export const ingestSmsBatchResponse = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          status: { type: 'string', enum: ['QUEUED', 'AUTO_POSTED', 'DUPLICATE', 'IGNORED', 'ERROR'] },
          reason: nullableString,
          transactionId: nullableString,
          item: { ...smsAuditItemResponse, nullable: true },
        },
        required: ['index', 'status'],
      },
    },
  },
  required: ['results'],
};

export const smsAuditQuery = {
  type: 'object',
  properties: {
    status: {
      type: 'string',
      enum: ['PENDING', 'APPROVED', 'EDITED', 'REJECTED', 'ALL'],
      default: 'PENDING',
    },
    search: { type: 'string', minLength: 1, maxLength: 120 },
    ...paginationQuery,
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
  },
};

export const updateSmsAuditBody = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 120 },
    amount: { type: 'number', exclusiveMinimum: 0 },
    type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
    categoryId: { ...id, nullable: true },
    accountId: { ...id, nullable: true },
    transactionDate: dateOrDateTime,
    notes: { type: 'string', maxLength: 500, nullable: true },
    merchant: { type: 'string', maxLength: 120, nullable: true },
  },
};

export const approveSmsAuditBody = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 120 },
    amount: { type: 'number', exclusiveMinimum: 0 },
    type: { type: 'string', enum: ['INCOME', 'EXPENSE'] },
    categoryId: id,
    accountId: { ...id, nullable: true },
    transactionDate: dateOrDateTime,
    notes: { type: 'string', maxLength: 500, nullable: true },
    tagIds: { type: 'array', items: id },
  },
};

export const rejectSmsAuditBody = {
  type: 'object',
  properties: {
    reason: { type: 'string', maxLength: 300 },
  },
};

export const smsAuditApproveResponse = {
  type: 'object',
  properties: {
    item: smsAuditItemResponse,
    transaction: transactionResponse,
  },
  required: ['item', 'transaction'],
};

export const smsAuditRejectResponse = {
  type: 'object',
  properties: {
    item: smsAuditItemResponse,
  },
  required: ['item'],
};

export const smsAuditCountsResponse = {
  type: 'object',
  properties: {
    pending: { type: 'integer' },
    approved: { type: 'integer' },
    edited: { type: 'integer' },
    rejected: { type: 'integer' },
    total: { type: 'integer' },
  },
  required: ['pending', 'approved', 'edited', 'rejected', 'total'],
};

// ─── Bootstrap Sync ───────────────────────────────────────────────────────────

export const syncBootstrapQuery = {
  type: 'object',
  properties: {
    month: { type: 'integer', minimum: 1, maximum: 12 },
    year: { type: 'integer', minimum: 2000, maximum: 2100 },
    transactionLimit: { type: 'integer', minimum: 1, maximum: 200, default: 100 },
  },
};

export const syncBootstrapBudgetGoalResponse = {
  type: 'object',
  properties: {
    ...budgetGoalResponse.properties,
    spent: money,
  },
  required: [...budgetGoalResponse.required, 'spent'],
};

export const syncBootstrapResponse = {
  type: 'object',
  properties: {
    user: userResponse,
    categories: { type: 'array', items: categoryResponse },
    tags: { type: 'array', items: tagResponse },
    accounts: { type: 'array', items: accountResponse },
    transactions: { type: 'array', items: transactionResponse },
    budgetGoals: { type: 'array', items: syncBootstrapBudgetGoalResponse },
    loans: {
      type: 'object',
      properties: {
        data: { type: 'array', items: loanResponse },
        summary: loanListResponse.properties.summary,
      },
      required: ['data', 'summary'],
    },
    fixedDeposits: {
      type: 'object',
      properties: {
        data: { type: 'array', items: fixedDepositResponse },
        summary: fixedDepositListResponse.properties.summary,
      },
      required: ['data', 'summary'],
    },
    smsAuditCounts: smsAuditCountsResponse,
    serverTime: dateTime,
  },
  required: [
    'user',
    'categories',
    'tags',
    'accounts',
    'transactions',
    'budgetGoals',
    'loans',
    'fixedDeposits',
    'smsAuditCounts',
    'serverTime',
  ],
};
