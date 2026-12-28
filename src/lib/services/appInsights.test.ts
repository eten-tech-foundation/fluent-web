import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { addAppContext } from '@/lib/services/appInsights';

import type { ITelemetryItem } from '@microsoft/applicationinsights-web';

const { startedSdks } = vi.hoisted(() => ({ startedSdks: [] as Array<{ pageViews: number }> }));

vi.mock('@microsoft/applicationinsights-web', () => ({
  ApplicationInsights: class {
    pageViews = 0;
    constructor() {
      startedSdks.push(this);
    }
    loadAppInsights() {}
    addTelemetryInitializer() {}
    trackPageView() {
      this.pageViews += 1;
    }
  },
}));

describe('addAppContext', () => {
  it('puts the environment in the custom properties the SDK sends as customDimensions', () => {
    const item: ITelemetryItem = { name: 'PageView', data: { refUri: '/projects' } };

    expect(addAppContext(item, 'production')).toBe(true);

    expect(item.data).toMatchObject({ refUri: '/projects', environment: 'production' });
    expect(item.data).toHaveProperty('browserSize');
    expect(item.data).toHaveProperty('screenResolution');
  });

  it('tags browser telemetry with the fluent-web cloud role', () => {
    const item: ITelemetryItem = { name: 'Exception', tags: { 'ai.session.id': 'abc' } };

    addAppContext(item, 'staging');

    expect(item.tags).toEqual({ 'ai.session.id': 'abc', 'ai.cloud.role': 'fluent-web' });
  });

  it('works on an item with no data or tags yet', () => {
    const item: ITelemetryItem = { name: 'Trace' };

    addAppContext(item, 'development');

    expect(item.data?.environment).toBe('development');
    expect(item.tags?.['ai.cloud.role']).toBe('fluent-web');
  });
});

describe('starting telemetry', () => {
  // The service starts when its module loads, so each case loads the module again.
  async function loadServiceAt(path: string) {
    window.history.replaceState(null, '', path);
    vi.resetModules();
    return (await import('@/lib/services/appInsights')).default;
  }

  beforeEach(() => {
    startedSdks.length = 0;
    vi.stubEnv('VITE_APP_INSIGHTS_CONNECTION_STRING', 'InstrumentationKey=test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    window.history.replaceState(null, '', '/');
  });

  it('starts and records the page view on an ordinary page', async () => {
    const service = await loadServiceAt('/projects');

    expect(service.isReady()).toBe(true);
    expect(startedSdks).toEqual([{ pageViews: 1 }]);
  });

  // The router ignores case, so /A/ opens the same page.
  it.each(['/a/link-token', '/A/link-token'])(
    'does not start at %s, which holds a secret',
    async path => {
      const service = await loadServiceAt(path);

      expect(service.isReady()).toBe(false);
      expect(startedSdks).toEqual([]);
    }
  );
});
