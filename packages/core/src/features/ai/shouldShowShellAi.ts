import type { ShellUIConfig } from '../config/types';
import { isAiFeatureEnabled } from './isAiFeatureEnabled';

/**
 * On-device AI UI (Settings → AI, ShellAiHost) follows `config.ai.enabled`,
 * and hides when the company MCP policy is off.
 */
export function shouldShowShellAi(
  config: ShellUIConfig | undefined | null,
  companyMcpEnabled: boolean | null | undefined,
): boolean {
  if (companyMcpEnabled === false) return false;
  return isAiFeatureEnabled(config);
}
