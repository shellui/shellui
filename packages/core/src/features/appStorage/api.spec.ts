import { describe, expect, it } from 'vitest';
import { sanitizeAppNameHeader } from './api';

describe('sanitizeAppNameHeader', () => {
  it('strips control characters and code points above ISO-8859-1', () => {
    expect(sanitizeAppNameHeader('Notes 📝\u0007')).toBe('Notes');
    expect(sanitizeAppNameHeader('Café')).toBe('Café');
    expect(sanitizeAppNameHeader('📝')).toBe('');
    expect(sanitizeAppNameHeader(`  ${'a'.repeat(130)}  `)).toHaveLength(120);
  });
});
