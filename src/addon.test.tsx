// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import * as pageModule from './pages/attribution-page';
import enable from './addon';
import { makeAddonContext } from './test/factories';

vi.mock('./pages/attribution-page', { spy: true });

describe('addon entrypoint', () => {
  it('registers the route, mounts AttributionPage with the addon query client, and handles onDisable', async () => {
    const { ctx, api, routes, disableCallbacks } = makeAddonContext();

    enable(ctx);

    expect(ctx.router.add).toHaveBeenCalledTimes(1);
    expect(routes[0]).toMatchObject({
      id: 'portfolio-insights',
      path: '/addons/portfolio-insights',
    });

    const Component = routes[0].component!;
    render(<Component location={{ pathname: '/addons/portfolio-insights', search: '', hash: '', params: {} }} />);

    expect(await screen.findByRole('heading', { name: 'Portfolio Insights' })).toBeInTheDocument();
    expect(api.query.getClient).toHaveBeenCalled();
    expect(api.settings.get).toHaveBeenCalledTimes(1);

    expect(disableCallbacks).toHaveLength(1);
    expect(() => disableCallbacks[0]()).not.toThrow();

    const { container } = render(<Component location={{ pathname: '/addons/portfolio-insights', search: '', hash: '', params: {} }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('catches render errors in PageErrorBoundary, logs them, handles empty messages, and recovers on Try again', async () => {
    const user = userEvent.setup();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ctx, api, routes, disableCallbacks } = makeAddonContext();
    const actual = await vi.importActual<typeof import('./pages/attribution-page')>('./pages/attribution-page');
    let thrownError: Error | null = new Error('unexpected render failure');
    const pageSpy = vi.spyOn(pageModule, 'AttributionPage').mockImplementation((props) => {
      if (thrownError) throw thrownError;
      return actual.AttributionPage(props);
    });

    try {
      enable(ctx);
      const Component = routes[0].component!;
      render(<Component location={{ pathname: '/addons/portfolio-insights', search: '', hash: '', params: {} }} />);

      expect(screen.getByText('Something went wrong')).toBeInTheDocument();
      expect(screen.getByText('unexpected render failure')).toBeInTheDocument();
      expect(api.logger.error).toHaveBeenCalledWith('Render error in Portfolio Insights: unexpected render failure');

      thrownError = new Error('');
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(screen.getByText('An unexpected error occurred.')).toBeInTheDocument();
      expect(api.logger.error).toHaveBeenLastCalledWith('Render error in Portfolio Insights: An unexpected error occurred.');

      thrownError = null;
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('heading', { name: 'Portfolio Insights' })).toBeInTheDocument();
    } finally {
      pageSpy.mockRestore();
      errorSpy.mockRestore();
      disableCallbacks.forEach((cb) => cb());
    }
  });
});
