import { lazy, Suspense } from 'react';
import { useAuth } from '../auth/hooks/useAuth';
import { useConfig } from '../config/useConfig';
import { useMcpPersonalStatus } from '../settings/hooks/useMcpPersonalStatus';
import { AiUnavailableResponder } from './AiUnavailableResponder';
import { shouldShowShellAi } from './shouldShowShellAi';

/**
 * Lazy-load the full AiBridge (adapters / WebLLM engine graph) only when
 * `config.ai.enabled` is true and the company has not turned MCP off.
 * Other shells get a tiny unavailable responder.
 */
const AiBridgeLazy = lazy(() => import('./AiBridge').then((mod) => ({ default: mod.AiBridge })));

export function ShellAiHost() {
  const { config } = useConfig();
  const { session, isAuthenticated, user } = useAuth();
  const { companyMcpEnabled } = useMcpPersonalStatus(
    config,
    session?.accessToken ?? null,
    isAuthenticated,
    user?.id ?? null,
  );

  if (!shouldShowShellAi(config, companyMcpEnabled)) {
    return <AiUnavailableResponder />;
  }

  return (
    <Suspense fallback={null}>
      <AiBridgeLazy />
    </Suspense>
  );
}
