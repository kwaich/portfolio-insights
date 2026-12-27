import { HOST_DEPENDENCIES } from '@wealthfolio/addon-sdk/host-dependencies';
import { PERMISSION_CATEGORIES, isBaselineCategory } from '@wealthfolio/addon-sdk/permissions';
import { describe, expect, it } from 'vitest';
import manifest from '../manifest.json';
import pkg from '../package.json';
import { hostProvidedDependencies } from '../vite.config';

describe('addon contract invariants', () => {
  it('keeps package.json and manifest.json versions in sync', () => {
    expect(manifest.version).toBe(pkg.version);
  });

  it('keeps host dependencies in sync across manifest.json, package.json, SDK, and vite.config.ts', () => {
    expect(manifest.hostDependencies).toEqual(pkg.peerDependencies);
    expect(manifest.hostDependencies).toEqual(HOST_DEPENDENCIES);

    const externals = new Set(hostProvidedDependencies);
    for (const dep of Object.keys(manifest.hostDependencies)) {
      expect(externals.has(dep), `missing ${dep} in vite.config.ts hostProvidedDependencies`).toBe(true);
    }
  });

  it('declares only valid non-baseline permissions with purposes', () => {
    const categories = new Map(PERMISSION_CATEGORIES.map((c) => [c.id, new Set(c.functions)]));
    for (const perm of manifest.permissions) {
      expect(isBaselineCategory(perm.category), `${perm.category} is a baseline category`).toBe(false);
      const allowedFns = categories.get(perm.category);
      expect(allowedFns, `unknown permission category: ${perm.category}`).toBeDefined();
      for (const fn of perm.functions) {
        expect(allowedFns!.has(fn), `unknown function ${perm.category}.${fn}`).toBe(true);
      }
      expect(perm.purpose.trim().length).toBeGreaterThan(0);
    }
  });

  it('points every sidebar link at a declared route', () => {
    const routeIds = new Set(manifest.contributes.routes.map((r) => r.id));
    for (const link of manifest.contributes.links.sidebar) {
      expect(routeIds.has(link.route), `sidebar link ${link.id} targets undeclared route ${link.route}`).toBe(true);
    }
  });
});
