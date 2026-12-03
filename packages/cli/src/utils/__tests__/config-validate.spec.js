import { describe, expect, it } from 'vitest';
import { getConfigValidator, validateConfig } from '../config-validate.js';

const item = (path, label = 'Notes') => ({ label, path, url: 'https://notes.example/' });

function refusal(config) {
  try {
    validateConfig(config, { source: 'shellui.config.json' });
  } catch (error) {
    return error;
  }
  return null;
}

describe('navigation paths under app', () => {
  it('refuses `app` in the schema, in any case and with a leading slash', () => {
    const validate = getConfigValidator();
    for (const path of ['app', 'App', '/app', 'app/x', '/APP/x/y']) {
      expect(validate({ navigation: [item(path)] }), path).toBe(false);
    }
  });

  it('accepts paths that only look like `app`', () => {
    const validate = getConfigValidator();
    for (const path of ['apps', 'application', 'my-app', 'notes/app', 'app-store']) {
      expect(validate({ navigation: [item(path)] }), path).toBe(true);
    }
  });

  it('names the item and the reserved segment, and says what to rename it to', () => {
    const error = refusal({ navigation: [item('app', 'Team Wiki')] });
    expect(error?.code).toBe('CONFIG_VALIDATION');
    expect(error.validationErrors).toEqual([
      '/navigation/0 (Team Wiki): the path "app" uses "app", which the shell reserves for apps installed from the marketplace. Rename it, for example to "team-wiki".',
    ]);
    expect(error.message).toContain('shellui.config.json');
    expect(error.message).not.toMatch(/anyOf|additional property|required property/);
  });

  it('suggests the rest of the path, and an item inside a group', () => {
    const error = refusal({
      navigation: [item('home'), { title: 'Tools', items: [item('/App/crm/', 'CRM')] }],
    });
    expect(error.validationErrors).toEqual([
      '/navigation/1/items/0 (CRM): the path "/App/crm/" uses "app", which the shell reserves for apps installed from the marketplace. Rename it, for example to "crm".',
    ]);
  });

  it('never suggests `app` itself', () => {
    const error = refusal({ navigation: [item('app', 'App')] });
    expect(error.validationErrors[0]).toContain('for example to "my-app"');
  });

  it('keeps the other errors, and names every reserved item', () => {
    const error = refusal({
      navigation: [item('app/a', 'A'), { label: 'Broken', path: 'broken' }, item('app/b', 'B')],
    });
    expect(error.validationErrors.filter((line) => line.includes('reserves'))).toHaveLength(2);
    expect(error.validationErrors.some((line) => line.startsWith('/navigation/1 '))).toBe(true);
  });

  it('keeps the plain message for other pattern errors', () => {
    const error = refusal({ navigation: [{ ...item('ok'), url: 5 }] });
    expect(error.validationErrors.join('\n')).not.toContain('reserves');
  });
});
