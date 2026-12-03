/**
 * Tells every other shell document of this origin that the saved navigation layout changed:
 * the sidebar frame when Settings saves from its modal, and other tabs. It carries no layout.
 * Each receiver reads the saved layout again through its own storage adapter, so identity
 * stays the only source and every receiver validates what it reads.
 */
const CHANNEL = 'shellui:navigation-overlay';

type Listener = () => void;

/** `source` names the sender, so a document never reloads for its own save. */
export function announceOverlaySaved(scope: string | null, source: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ scope, source });
  channel.close();
}

/** Call `listener` when another document saved a layout for `scope`. Returns the unsubscribe. */
export function onOverlaySaved(
  scope: string | null,
  source: string,
  listener: Listener,
): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<{ scope?: string | null; source?: string }>) => {
    if (event.data?.scope === scope && event.data.source !== source) listener();
  };
  return () => channel.close();
}
