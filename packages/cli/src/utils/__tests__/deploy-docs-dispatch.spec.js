import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const workflowPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../../.github/workflows/deploy-docs.yml',
);

function logTriggerScript(yaml) {
  const match = yaml.match(/name: Log trigger[\s\S]*?\n {8}run: \|\n([\s\S]*?)(?=\n {6}- name:)/);
  expect(match, 'log trigger run block').toBeTruthy();
  const raw = match[1];
  expect(raw).not.toContain('${{');
  const lines = raw.split('\n').filter((line) => line.trim().length > 0);
  const indent = Math.min(...lines.map((line) => line.match(/^ */)[0].length));
  return lines.map((line) => line.slice(indent)).join('\n');
}

describe('SH-09 docs workflow dispatch log', () => {
  test('a dispatch payload of $(echo pwned) is printed as text and does not run', () => {
    const script = logTriggerScript(fs.readFileSync(workflowPath, 'utf8'));
    const marker = path.join(os.tmpdir(), `sh09-${process.pid}-${Date.now()}`);
    const payload = `$(touch ${marker})`;
    const result = spawnSync('bash', ['--noprofile', '--norc', '-c', script], {
      env: { REQUESTED_BY: payload, SOURCE_SHA: '$(echo pwned)' },
      encoding: 'utf8',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Rebuild requested by: ${payload}`);
    expect(result.stdout).toContain('Source commit: $(echo pwned)');
    expect(result.stdout).not.toContain('\npwned');
    expect(fs.existsSync(marker)).toBe(false);
  });
});
