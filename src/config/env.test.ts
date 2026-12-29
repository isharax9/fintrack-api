import { describe, expect, it } from 'vitest';
import { envSchema, parseEnvBoolean } from './env';

const baseEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/test',
  REDIS_URL: 'redis://localhost:6379',
  ACCESS_TOKEN_SECRET: 'test_access_secret',
  REFRESH_TOKEN_SECRET: 'test_refresh_secret',
  RESEND_API_KEY: 're_test_key',
};

describe('env schema boolean parsing', () => {
  it('parses string "false", "0", empty string, and boolean false as false', () => {
    for (const falsyValue of ['false', 'FALSE', ' 0 ', '', false]) {
      const parsed = envSchema.parse({
        ...baseEnv,
        TRUST_PROXY: falsyValue,
        ENABLE_CRON: falsyValue,
      });
      expect(parsed.TRUST_PROXY).toBe(false);
      expect(parsed.ENABLE_CRON).toBe(false);
    }
  });

  it('parses string "true", "1", and boolean true as true', () => {
    for (const truthyValue of ['true', 'TRUE', '1', true]) {
      const parsed = envSchema.parse({
        ...baseEnv,
        TRUST_PROXY: truthyValue,
        ENABLE_CRON: truthyValue,
      });
      expect(parsed.TRUST_PROXY).toBe(true);
      expect(parsed.ENABLE_CRON).toBe(true);
    }
  });

  it('defaults TRUST_PROXY and ENABLE_CRON to false when omitted', () => {
    const parsed = envSchema.parse(baseEnv);
    expect(parsed.TRUST_PROXY).toBe(false);
    expect(parsed.ENABLE_CRON).toBe(false);
  });

  it('rejects unrecognized non-boolean string values', () => {
    expect(parseEnvBoolean('maybe')).toBe('maybe');
    const result = envSchema.safeParse({
      ...baseEnv,
      TRUST_PROXY: 'maybe',
    });
    expect(result.success).toBe(false);
  });
});
