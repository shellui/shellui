import { describe, expect, it } from 'vitest';
import type { ShellUIConfig } from '../config/types';
import { shouldShowShellAi } from './shouldShowShellAi';

const enabled = { ai: { enabled: true } } as ShellUIConfig;

describe('shouldShowShellAi', () => {
  it('follows config.ai.enabled when the company policy is on or unknown', () => {
    expect(shouldShowShellAi(enabled, true)).toBe(true);
    expect(shouldShowShellAi(enabled, null)).toBe(true);
    expect(shouldShowShellAi(enabled, undefined)).toBe(true);
    expect(shouldShowShellAi({} as ShellUIConfig, true)).toBe(false);
  });

  it('hides all AI UI when the company MCP policy is off', () => {
    expect(shouldShowShellAi(enabled, false)).toBe(false);
  });
});
