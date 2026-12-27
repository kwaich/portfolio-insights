import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AddonContext, AddonEnableFunction } from '@wealthfolio/addon-sdk';
import { Alert, AlertDescription, AlertTitle, Button } from '@wealthfolio/ui';
import { Component, type ReactNode } from 'react';
import { AttributionPage } from './pages/attribution-page';

// The host owns a single React root per addon and mounts the route `component`
// itself (`createElement(Component, { location })`) with no access to the addon
// context. Capture it at enable time so the route wrapper can hand it down.
// (Do NOT call createRoot yourself — the host manages the lifecycle.)
let addonCtx: AddonContext | undefined;

class PageErrorBoundary extends Component<{ children: ReactNode }, { errorMessage: string | null }> {
  state: { errorMessage: string | null } = { errorMessage: null };

  static getDerivedStateFromError(error: unknown) {
    const message = error instanceof Error && error.message ? error.message : 'An unexpected error occurred.';
    return { errorMessage: message };
  }

  componentDidCatch(error: unknown) {
    addonCtx?.api.logger.error(`Render error in Portfolio Insights: ${error instanceof Error ? error.message : String(error)}`);
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div className="p-6">
          <Alert variant="destructive">
            <AlertTitle>Something went wrong</AlertTitle>
            <AlertDescription className="space-y-3">
              <p>{this.state.errorMessage}</p>
              <Button size="sm" variant="outline" onClick={() => this.setState({ errorMessage: null })}>
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        </div>
      );
    }
    return this.props.children;
  }
}

// Route component. The sidebar entry + route are declared in manifest.json
// (`contributes.routes` + `contributes.links`), so the host renders navigation
// without booting the addon; this component only runs when the route is first
// visited. The QueryClientProvider reuses this addon's isolated cache across
// route navigations; invalidations/refetches are bridged to the host.
const AddonRoute = () => {
  if (!addonCtx) return null;
  return (
    <QueryClientProvider client={addonCtx.api.query.getClient() as QueryClient}>
      <PageErrorBoundary>
        <AttributionPage ctx={addonCtx} />
      </PageErrorBoundary>
    </QueryClientProvider>
  );
};

const enable: AddonEnableFunction = (ctx) => {
  addonCtx = ctx;

  // The route `id` MUST match `contributes.routes[].id` in manifest.json.
  // The host derives this root path from the manifest addon id.
  ctx.router.add({
    id: 'portfolio-insights',
    path: '/addons/portfolio-insights',
    component: AddonRoute,
  });

  // The host owns the React root, so there is nothing to unmount here.
  ctx.onDisable(() => {
    addonCtx = undefined;
  });
};

export default enable;
