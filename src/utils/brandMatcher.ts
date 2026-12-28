import { BRAND_BY_KEY, BRAND_CATALOG, type BrandDefinition, type BrandGroup } from './brandCatalog.generated';

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface CompiledAlias {
  key: string;
  group: BrandGroup;
  aliasLength: number;
  pattern: RegExp;
}

// Compile longest aliases first so "Cargills Bank" beats "Cargills" and "People's Bank" beats shorter tokens.
const COMPILED_ALIASES: CompiledAlias[] = BRAND_CATALOG.flatMap((brand) =>
  brand.aliases.map((alias) => {
    const trimmed = alias.trim();
    const startsWithWord = /^[a-z0-9]/i.test(trimmed);
    const endsWithWord = /[a-z0-9]$/i.test(trimmed);
    const prefix = startsWithWord ? '(?:^|[^a-z0-9])' : '';
    const suffix = endsWithWord ? '(?:$|[^a-z0-9])' : '';
    return {
      key: brand.key,
      group: brand.group,
      aliasLength: trimmed.length,
      pattern: new RegExp(`${prefix}${escapeRegex(trimmed)}${suffix}`, 'i'),
    };
  }),
).sort((a, b) => b.aliasLength - a.aliasLength);

const SMS_SENDER_LOOKUP: ReadonlyMap<string, string> = new Map(
  BRAND_CATALOG.flatMap((brand) =>
    brand.smsSenders.map((sender) => [sender.toUpperCase().replace(/[^A-Z0-9]/g, ''), brand.key] as const),
  ),
);

export const normalizeBrandKey = (key?: string | null): string | null => {
  if (!key) return null;
  const cleaned = key.trim().toLowerCase();
  if (!cleaned) return null;
  return BRAND_BY_KEY.has(cleaned) ? cleaned : null;
};

export const getBrandDefinition = (key?: string | null): BrandDefinition | null => {
  const normalized = normalizeBrandKey(key);
  return normalized ? BRAND_BY_KEY.get(normalized) ?? null : null;
};

export const matchBrandFromText = (
  text?: string | null,
  preferredGroups?: readonly BrandGroup[],
): string | null => {
  if (!text) return null;
  const cleaned = text.trim();
  if (!cleaned) return null;

  if (preferredGroups && preferredGroups.length > 0) {
    const preferredSet = new Set(preferredGroups);
    for (const candidate of COMPILED_ALIASES) {
      if (preferredSet.has(candidate.group) && candidate.pattern.test(cleaned)) {
        return candidate.key;
      }
    }
  }

  for (const candidate of COMPILED_ALIASES) {
    if (candidate.pattern.test(cleaned)) {
      return candidate.key;
    }
  }

  return null;
};

export const matchBankFromSmsSender = (sender?: string | null): string | null => {
  if (!sender) return null;
  const compact = sender.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!compact) return null;

  const direct = SMS_SENDER_LOOKUP.get(compact);
  if (direct) return direct;

  // Fallback to prefix/word match among bank & wallet groups
  return matchBrandFromText(sender, ['LK_BANK', 'WALLET_CARD', 'LK_MERCHANT']);
};

export const resolveExplicitOrInferredBrandKey = (
  explicitBrandKey: string | null | undefined,
  fallbackText?: string | null,
  preferredGroups?: readonly BrandGroup[],
): string | null => {
  // Explicit null means caller deliberately cleared override; undefined means infer
  if (explicitBrandKey !== undefined) {
    return normalizeBrandKey(explicitBrandKey);
  }
  return matchBrandFromText(fallbackText, preferredGroups);
};
