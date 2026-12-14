import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/env', () => ({
  env: {
    GEMINI_API_KEY: 'test-gemini-key',
  },
}));

describe('ai.service Gemini fallback', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns null on fetch AbortError timeout during receipt parsing', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new DOMException('The operation was aborted', 'AbortError'));
    const { parseReceiptWithGemini } = await import('./ai.service');

    const result = await parseReceiptWithGemini({
      rawText: 'KEELLS SUPER\nMilk 450.00',
      categories: [{ id: 'c1', name: 'Food' }],
      accounts: [{ id: 'a1', name: 'Cash', type: 'CASH' }],
    });

    expect(result).toBeNull();
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('returns null on HTTP 503 error during bank SMS parsing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('Service Unavailable', { status: 503 }));
    const { parseBankSmsWithGemini } = await import('./ai.service');

    const result = await parseBankSmsWithGemini({
      sender: 'COMBANK',
      rawMessage: 'Paid LKR 500 at Dialog',
      categories: [{ id: 'c1', name: 'Utilities' }],
      accounts: [{ id: 'a1', name: 'Cash', type: 'CASH' }],
    });

    expect(result).toBeNull();
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });
});
