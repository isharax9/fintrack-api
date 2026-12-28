import { describe, expect, it } from 'vitest';
import {
  matchBankFromSmsSender,
  matchBrandFromText,
  normalizeBrandKey,
  resolveExplicitOrInferredBrandKey,
} from './brandMatcher';

describe('brandMatcher', () => {
  it('matches Sri Lankan banks, wallets, fashion shops, tech shops, and global brands accurately', () => {
    expect(matchBrandFromText('BOC Savings Account', ['LK_BANK'])).toBe('boc');
    expect(matchBrandFromText('Commercial Bank Visa Debit', ['LK_BANK'])).toBe('combank');
    expect(matchBrandFromText("People's Bank Current Account", ['LK_BANK'])).toBe('peoples_bank');
    expect(matchBrandFromText('Sampath Vishwa Transfer', ['LK_BANK'])).toBe('sampath');
    expect(matchBrandFromText('Hatton National Bank FD', ['LK_BANK'])).toBe('hnb');
    expect(matchBrandFromText('Netflix Subscription')).toBe('netflix');
    expect(matchBrandFromText('Nike Air Max Purchase')).toBe('nike');
    expect(matchBrandFromText('Adidas Running Shoes')).toBe('adidas');
    expect(matchBrandFromText('Starbucks Iced Latte')).toBe('starbucks');
    expect(matchBrandFromText('YouTube Premium Family')).toBe('youtube');
    expect(matchBrandFromText('Nolimit Pettah Shopping')).toBe('nolimit');
    expect(matchBrandFromText('Nanotek RTX 4070 Build')).toBe('nanotek');
    expect(matchBrandFromText('Carnage Activewear Order')).toBe('carnage');
  });

  it('prevents false-positive substring collisions on short acronyms (word boundary safety)', () => {
    expect(matchBrandFromText('Robot vacuum cleaner')).toBeNull();
    expect(matchBrandFromText('Leather handbag repair')).toBeNull();
    expect(matchBrandFromText('Sandbox testing fees')).toBeNull();
    expect(matchBrandFromText('Iceberg lettuce groceries')).toBeNull();
    expect(matchBrandFromText('Backyard garden tools')).toBeNull();
  });

  it('prefers longest/most specific alias (Cargills Bank vs Cargills Food City)', () => {
    expect(matchBrandFromText('Cargills Bank Savings', ['LK_BANK'])).toBe('cargills_bank');
    expect(matchBrandFromText('Cargills Food City Nugegoda')).toBe('cargills_food_city');
  });

  it('maps Sri Lankan bank SMS senders reliably', () => {
    expect(matchBankFromSmsSender('BOCONLINE')).toBe('boc');
    expect(matchBankFromSmsSender('COMBANK')).toBe('combank');
    expect(matchBankFromSmsSender('SAMPATHTXN')).toBe('sampath');
    expect(matchBankFromSmsSender('DFCC Bank')).toBe('dfcc');
    expect(matchBankFromSmsSender('FRIMI')).toBe('frimi');
    expect(matchBankFromSmsSender('KOKO')).toBe('koko');
    expect(matchBankFromSmsSender('DIALOG BILL')).toBe('dialog');
  });

  it('respects explicit overrides, explicit null clearing, and unknown brandKey fallback', () => {
    expect(normalizeBrandKey('BOC')).toBe('boc');
    expect(normalizeBrandKey('unknown_future_brand')).toBeNull();
    expect(resolveExplicitOrInferredBrandKey('nike', 'Running shoes')).toBe('nike');
    expect(resolveExplicitOrInferredBrandKey(null, 'BOC Savings')).toBeNull();
    expect(resolveExplicitOrInferredBrandKey(undefined, 'BOC Savings', ['LK_BANK'])).toBe('boc');
  });
});
