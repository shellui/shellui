import { describe, expect, it } from 'vitest';
import { companyPathMoves } from './library';
import type { InstalledAppRecord } from './overlay';

const app = (path: string) => ({ path }) as InstalledAppRecord;

describe('companyPathMoves', () => {
  it('maps the path a company app had before `app/` to its path now', () => {
    const moves = companyPathMoves([app('app/crm'), app('app/legal/terms')], new Set());
    expect([...moves]).toEqual([
      ['crm', 'app/crm'],
      ['legal/terms', 'app/legal/terms'],
    ]);
  });

  it('leaves a path that a static item holds with that item', () => {
    const moves = companyPathMoves([app('app/about'), app('app/crm')], new Set(['about']));
    expect([...moves]).toEqual([['crm', 'app/crm']]);
  });

  it('skips a record outside `app/`', () => {
    expect(companyPathMoves([app('crm'), app('app/')], new Set()).size).toBe(0);
  });
});
