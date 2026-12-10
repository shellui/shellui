import { sanitizeCapabilityList, type AppCapability } from '@shellui/sdk';
import type { InstallSummary } from './installApp';
import type { InstalledAppRecord } from './overlay';

const KEY = 'shellui.companyCapabilityDecisions';

/** One member's choice for a company app. Stored on this browser for that account and origin. */
export interface CompanyCapabilityDecision {
  status: 'granted' | 'declined';
  /** Extras the dialog offered. `auth` is never stored. */
  capabilities: string[];
  /** Origin the member confirmed. A different origin needs a new answer. */
  origin: string;
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function extrasOf(capabilities: readonly string[]): string[] {
  return capabilities.filter(
    (capability) => capability !== 'theme' && capability !== 'locale' && capability !== 'auth',
  );
}

export function readCompanyCapabilityDecisions(
  scope: string,
): Record<string, CompanyCapabilityDecision> {
  try {
    const parsed = JSON.parse(browserStorage()?.getItem(`${KEY}:${scope}`) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const decisions: Record<string, CompanyCapabilityDecision> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue;
      const item = value as Record<string, unknown>;
      if (item.status !== 'granted' && item.status !== 'declined') continue;
      if (typeof item.origin !== 'string' || !item.origin) continue;
      if (!Array.isArray(item.capabilities)) continue;
      decisions[id] = {
        status: item.status,
        origin: item.origin,
        capabilities: item.capabilities.filter(
          (capability) => typeof capability === 'string' && capability !== 'auth',
        ),
      };
    }
    return decisions;
  } catch {
    return {};
  }
}

export function writeCompanyCapabilityDecision(
  scope: string,
  appId: string,
  decision: CompanyCapabilityDecision,
): void {
  const all = readCompanyCapabilityDecisions(scope);
  all[appId] = {
    status: decision.status,
    origin: decision.origin,
    capabilities: decision.capabilities.filter((capability) => capability !== 'auth'),
  };
  try {
    browserStorage()?.setItem(`${KEY}:${scope}`, JSON.stringify(all));
  } catch {
    // The choice still applies until this page is closed.
  }
}

function decisionForOrigin(
  app: InstalledAppRecord,
  decision: CompanyCapabilityDecision | undefined,
): CompanyCapabilityDecision | undefined {
  if (!decision || decision.origin !== app.origin) return undefined;
  return decision;
}

/** Theme and language until this member grants the extras. `auth` is never included. */
export function applyCompanyCapabilityDecision(
  app: InstalledAppRecord,
  decision: CompanyCapabilityDecision | undefined,
): InstalledAppRecord {
  const matched = decisionForOrigin(app, decision);
  if (matched?.status !== 'granted') {
    return { ...app, capabilities: ['theme', 'locale'] };
  }
  const granted = new Set(matched.capabilities);
  const extras = extrasOf(app.capabilities).filter((capability) => granted.has(capability));
  return {
    ...app,
    capabilities: sanitizeCapabilityList(['theme', 'locale', ...extras], true),
  };
}

/**
 * True when the catalog asks for more than theme and language, and this member has not
 * answered, or now asks for an extra (such as `app-token`) the member was never offered.
 */
export function companyAppNeedsConfirm(
  app: InstalledAppRecord,
  decision: CompanyCapabilityDecision | undefined,
): boolean {
  const extras = extrasOf(app.capabilities);
  const matched = decisionForOrigin(app, decision);
  if (matched) return extras.some((capability) => !matched.capabilities.includes(capability));
  return extras.length > 0;
}

function companyConfirmCapabilities(app: InstalledAppRecord): AppCapability[] {
  return app.capabilities.filter((capability) => capability !== 'auth');
}

export function companyConfirmSummary(
  app: InstalledAppRecord,
  rawApps: readonly unknown[],
): InstallSummary {
  const raw = rawApps.find((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const record = entry as Record<string, unknown>;
    return record.slug === app.id || record.id === app.id;
  });
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const requested = Array.isArray(record.capabilities) ? record.capabilities : [];
  const deniedPrivileged =
    requested.includes('auth') ||
    requested.includes('childFrames') ||
    requested.includes('safeForAuthToken') ||
    record.safeForAuthToken === true ||
    (record.childFrames !== undefined && record.childFrames !== null);
  return {
    name: app.name,
    origin: app.origin,
    capabilities: companyConfirmCapabilities(app),
    deniedPrivileged,
    update: false,
  };
}
