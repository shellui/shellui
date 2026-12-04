import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';
import {
  AI_CSP_CONNECT_SRC,
  buildShellContentSecurityPolicy,
  SHELL_THEME_INIT_SCRIPT,
  computeThemeInitScriptHash,
  describeShellCspHeaderMode,
  formatShellCspHeadersFile,
  resolveShellCspHeaders,
} from '../csp.js';

describe('buildShellContentSecurityPolicy', () => {
  it('includes script hash for inline theme bootstrap', () => {
    const policy = buildShellContentSecurityPolicy({ useScriptHash: true });
    expect(policy).toContain(computeThemeInitScriptHash());
    expect(policy).toContain("script-src 'self'");
  });

  it('allows localhost companions in frame-src', () => {
    const policy = buildShellContentSecurityPolicy({ useScriptHash: true });
    expect(policy).toContain('frame-src');
    expect(policy).toContain('http://localhost:*');
  });

  it('adds backend origin to connect-src when configured', () => {
    const policy = buildShellContentSecurityPolicy({
      useScriptHash: true,
      backendUrl: 'http://localhost:8000',
    });
    expect(policy).toContain('http://localhost:8000');
  });

  it('does not widen AI hosts when aiEnabled is false', () => {
    const policy = buildShellContentSecurityPolicy({
      useScriptHash: true,
      aiEnabled: false,
    });
    expect(policy).not.toContain('huggingface.co');
    expect(policy).not.toContain("'wasm-unsafe-eval'");
    expect(policy).not.toContain('worker-src');
  });

  it('adds Ollama, HF, worker-src, and wasm-unsafe-eval when AI is enabled', () => {
    const policy = buildShellContentSecurityPolicy({
      useScriptHash: true,
      aiEnabled: true,
    });
    expect(policy).toContain('http://127.0.0.1:*');
    expect(policy).toContain('http://localhost:*');
    for (const host of AI_CSP_CONNECT_SRC) {
      expect(policy).toContain(host);
    }
    expect(policy).toContain("'wasm-unsafe-eval'");
    expect(policy).toContain("worker-src 'self' blob:");
  });
});

describe('resolveShellCspHeaders', () => {
  it('defaults to report-only (staged rollout)', () => {
    const headers = resolveShellCspHeaders({ security: { csp: {} } }, { useScriptHash: true });
    expect(headers['Content-Security-Policy-Report-Only']).toBeTruthy();
    expect(headers['Content-Security-Policy']).toBeUndefined();
  });

  it('stays report-only for dev commands', () => {
    const headers = resolveShellCspHeaders({}, { useScriptHash: true, mode: 'development' });
    expect(headers['Content-Security-Policy-Report-Only']).toContain("frame-ancestors 'self'");
    expect(headers['Content-Security-Policy']).toBeUndefined();
  });

  it('enforces CSP in production, including frame-ancestors', () => {
    const headers = resolveShellCspHeaders({}, { useScriptHash: true, mode: 'production' });
    expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'self'");
    expect(headers['Content-Security-Policy-Report-Only']).toBeUndefined();
    const file = formatShellCspHeadersFile(headers);
    expect(file).toContain('Content-Security-Policy:');
    expect(file).not.toContain('Content-Security-Policy-Report-Only');
  });

  it('adds storage, the AI service, and the Sentry ingest host to connect-src', () => {
    const headers = resolveShellCspHeaders(
      {
        storage: { url: 'https://storage.example/api' },
        aiService: { url: 'https://ai.example' },
        sentry: { dsn: 'https://public@o123.ingest.sentry.io/789' },
        security: { csp: { connectSrc: ['https://extra.example'] } },
      },
      { useScriptHash: true, mode: 'production' },
    );
    const policy = headers['Content-Security-Policy'];
    expect(policy).toContain('https://storage.example');
    expect(policy).toContain('https://ai.example');
    expect(policy).toContain('https://o123.ingest.sentry.io');
    expect(policy).toContain('https://extra.example');
  });

  it('names report-only when enforce is off', () => {
    const headers = resolveShellCspHeaders(
      { security: { csp: { enforce: false } } },
      { mode: 'production' },
    );
    expect(describeShellCspHeaderMode(headers)).toBe('report-only');
    expect(
      describeShellCspHeaderMode(resolveShellCspHeaders({}, { mode: 'production' })),
    ).toBe('enforcing');
  });

  it('lets a self-hoster turn enforce off in production', () => {
    const headers = resolveShellCspHeaders(
      { security: { csp: { enforce: false } } },
      { useScriptHash: true, mode: 'production' },
    );
    expect(headers['Content-Security-Policy']).toBeUndefined();
    expect(headers['Content-Security-Policy-Report-Only']).toContain("frame-ancestors 'self'");
  });

  it('can emit enforcing CSP when configured', () => {
    const headers = resolveShellCspHeaders(
      { security: { csp: { enforce: true, reportOnly: false } } },
      { useScriptHash: true },
    );
    expect(headers['Content-Security-Policy']).toBeTruthy();
    expect(headers['Content-Security-Policy-Report-Only']).toBeUndefined();
  });

  it('omits AI CSP extras by default (ai.enabled omitted)', () => {
    const headers = resolveShellCspHeaders({ security: { csp: {} } }, { useScriptHash: true });
    const policy = headers['Content-Security-Policy-Report-Only'];
    expect(policy).not.toContain('huggingface.co');
    expect(policy).not.toContain("'wasm-unsafe-eval'");
  });

  it('includes AI CSP extras when ai.enabled is true', () => {
    const headers = resolveShellCspHeaders(
      { ai: { enabled: true }, security: { csp: {} } },
      { useScriptHash: true },
    );
    const policy = headers['Content-Security-Policy-Report-Only'];
    expect(policy).toContain('huggingface.co');
    expect(policy).toContain("'wasm-unsafe-eval'");
  });

  it('omits AI CSP extras when ai.enabled is false', () => {
    const headers = resolveShellCspHeaders(
      { ai: { enabled: false }, security: { csp: {} } },
      { useScriptHash: true },
    );
    const policy = headers['Content-Security-Policy-Report-Only'];
    expect(policy).not.toContain('huggingface.co');
    expect(policy).not.toContain("'wasm-unsafe-eval'");
  });
});

describe('computeThemeInitScriptHash', () => {
  it('matches the exact inline script in the core index.html', () => {
    const indexHtml = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../../core/src/index.html',
    );
    const html = fs.readFileSync(indexHtml, 'utf8');
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(inline).toHaveLength(1);
    expect(SHELL_THEME_INIT_SCRIPT).toBe(inline[0][1]);
    const digest = crypto.createHash('sha256').update(inline[0][1], 'utf8').digest('base64');
    expect(computeThemeInitScriptHash()).toBe(`'sha256-${digest}'`);
  });
});

describe('production theme script hash', () => {
  it('matches the inline script in a built dist/web/index.html', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellui-csp-build-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'shellui.config.json'),
        JSON.stringify({ title: 't', navigation: [] }),
      );
      const { spawnSync } = await import('node:child_process');
      spawnSync('git', ['init', '-q'], { cwd: dir });
      const cli = fileURLToPath(new URL('../../../src/cli.js', import.meta.url));
      const result = spawnSync(process.execPath, [cli, 'build', dir], {
        encoding: 'utf8',
        cwd: dir,
      });
      if (result.status !== 0) {
        throw new Error(result.stderr || result.stdout || `build exited ${result.status}`);
      }
      const html = fs.readFileSync(path.join(dir, 'dist/web/index.html'), 'utf8');
      const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
      expect(inline).toHaveLength(1);
      expect(SHELL_THEME_INIT_SCRIPT).toBe(inline[0][1]);
      const digest = crypto.createHash('sha256').update(inline[0][1], 'utf8').digest('base64');
      expect(computeThemeInitScriptHash()).toBe(`'sha256-${digest}'`);
      const headersFile = fs.readFileSync(path.join(dir, 'dist/web/_headers'), 'utf8');
      expect(headersFile).toContain('Content-Security-Policy:');
      expect(headersFile).toContain("frame-ancestors 'self'");
      expect(headersFile).not.toContain('Content-Security-Policy-Report-Only');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('marketplace api in connect-src', () => {
  it('allows the default API when marketplace is on', () => {
    const headers = resolveShellCspHeaders({ marketplace: true });
    expect(headers['Content-Security-Policy-Report-Only']).toContain(
      'https://api.marketplace.shellui.com',
    );
  });

  it('allows a configured API and nothing when marketplace is off', () => {
    const on = resolveShellCspHeaders({ marketplace: { apiUrl: 'https://mkt.example.com/x' } });
    expect(on['Content-Security-Policy-Report-Only']).toContain('https://mkt.example.com');
    const off = resolveShellCspHeaders({});
    expect(off['Content-Security-Policy-Report-Only']).not.toContain('marketplace');
  });
});
