import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { AttributionPage } from '@repo/src/pages/attribution-page';
import { createMockAddonContext } from './mock-ctx';
import './styles.css';

// Keep the default YTD view aligned with the deterministic sample data in mock-ctx.ts (ends 2026-12-27).
const RealDate = globalThis.Date;
const TIME_OFFSET = RealDate.parse('2026-12-27T12:00:00Z') - RealDate.now();
class PreviewDate extends RealDate {
  constructor(...args: ConstructorParameters<typeof RealDate> | []) {
    super(...(args.length === 0 ? [RealDate.now() + TIME_OFFSET] : (args as [number])));
  }
  static override now() {
    return RealDate.now() + TIME_OFFSET;
  }
}
globalThis.Date = PreviewDate as DateConstructor;

const { ctx, queryClient } = createMockAddonContext();

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AttributionPage ctx={ctx} />
  </QueryClientProvider>,
);
