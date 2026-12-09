// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  applyCompanyCapabilityDecision,
  companyAppNeedsConfirm,
  readCompanyCapabilityDecisions,
  writeCompanyCapabilityDecision,
} from './companyCapabilities';
import type { InstalledAppRecord } from './overlay';

const app = (origin: string): InstalledAppRecord =>
  ({
    id: 'crm',
    name: 'Team CRM',
    origin,
    url: `${origin}/`,
    path: 'app/crm',
    thirdParty: true,
    capabilities: ['theme', 'locale', 'ui', 'navigate'],
    installedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }) as InstalledAppRecord;

describe('company capability decisions', () => {
  it('keeps a grant only for the origin the member confirmed', () => {
    localStorage.clear();
    writeCompanyCapabilityDecision('["u1",1]', 'crm', {
      status: 'granted',
      origin: 'https://crm.example',
      capabilities: ['ui', 'navigate'],
    });
    const stored = readCompanyCapabilityDecisions('["u1",1]').crm;
    expect(applyCompanyCapabilityDecision(app('https://crm.example'), stored).capabilities).toEqual(
      ['theme', 'locale', 'ui', 'navigate'],
    );
    const moved = app('https://other.example');
    expect(applyCompanyCapabilityDecision(moved, stored).capabilities).toEqual(['theme', 'locale']);
    expect(companyAppNeedsConfirm(moved, stored)).toBe(true);
    expect(companyAppNeedsConfirm(app('https://crm.example'), stored)).toBe(false);
  });

  it('ignores a stored choice that has no origin', () => {
    localStorage.setItem(
      'shellui.companyCapabilityDecisions:["u1",1]',
      JSON.stringify({ crm: { status: 'granted', capabilities: ['ui'] } }),
    );
    expect(readCompanyCapabilityDecisions('["u1",1]').crm).toBeUndefined();
  });

  it('asks again when the company app now asks for an extra the member was never offered', () => {
    localStorage.clear();
    const stored = {
      status: 'granted' as const,
      origin: 'https://crm.example',
      capabilities: ['ui', 'navigate'],
    };
    const withToken = {
      ...app('https://crm.example'),
      capabilities: ['theme', 'locale', 'ui', 'navigate', 'app-token'],
    } as InstalledAppRecord;
    expect(companyAppNeedsConfirm(withToken, stored)).toBe(true);
    expect(applyCompanyCapabilityDecision(withToken, stored).capabilities).not.toContain(
      'app-token',
    );
    expect(
      companyAppNeedsConfirm(withToken, {
        ...stored,
        capabilities: ['ui', 'navigate', 'app-token'],
      }),
    ).toBe(false);
  });
});
