// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import enable from './addon';
import { makeAddonContext } from './test/factories';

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
  });
});
