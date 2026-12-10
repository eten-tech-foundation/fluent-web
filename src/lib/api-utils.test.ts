import { afterEach, describe, expect, it, vi } from 'vitest';

import { networkErrorKey } from '@/lib/api-utils';

afterEach(() => vi.restoreAllMocks());

describe('networkErrorKey', () => {
  it('blames the connection when the browser is offline (#542)', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    expect(networkErrorKey()).toBe('errorNoInternet');
  });

  it('blames the server when the browser is online (#542)', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);

    expect(networkErrorKey()).toBe('errorServerUnreachable');
  });
});
