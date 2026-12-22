# @shellui/sdk

JavaScript and TypeScript SDK for apps hosted in Shellui, the open-source app shell. Works with any framework. Call `init`, then use host chrome (toasts, dialogs, overlays) and storage. Do not reach into host DOM.

## Installation

```bash
npm install @shellui/sdk
```

Shellui **0.11.0** is the current stable release: `npm install @shellui/sdk@0.11.0`.

## Full SDK

```typescript
import { shellui } from '@shellui/sdk';

await shellui.init();
shellui.toast({ title: 'Hello', type: 'success' });
await shellui.appStorage.json.set('prefs', { theme: 'dark' });
```

## Tiny CDN script

For external pages that only need theme, language/region, navigation, and layout chrome (~2 KB min):

```html
<script
  src="https://cdn.jsdelivr.net/npm/@shellui/sdk/dist/shellui.tiny.js"
  async
></script>
<script>
  shellui.ready.then(() => shellui.applyTheme());
  shellui.on('theme', () => shellui.applyTheme());
</script>
```

Or via npm:

```typescript
import shellui from '@shellui/sdk/tiny';
```

API reference: [SDK docs](https://docs.shellui.com/sdk). Per-app JSON and files: [App storage](https://docs.shellui.com/features/app-storage).

## License

MIT
