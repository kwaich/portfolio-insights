import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { AttributionPage } from '@repo/src/pages/attribution-page';
import { createMockAddonContext } from './mock-ctx';
import './styles.css';

const { ctx, queryClient } = createMockAddonContext();

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AttributionPage ctx={ctx} />
  </QueryClientProvider>,
);
