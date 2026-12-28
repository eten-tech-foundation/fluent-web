import { type ReactNode, useState } from 'react';

import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import {
  type ProjectUser,
  useAddProjectUsers,
  useProjectUsers,
} from '@/features/projects/hooks/useProjectUsers';
import { config } from '@/lib/config';
import { ROLES } from '@/lib/types';
import { server } from '@/test/msw/server';
import { createTestQueryClient } from '@/test/render';

const usersUrl = `${config.api.url}/projects/5/users`;

const person = (userId: number, displayName: string): ProjectUser => ({
  projectId: 5,
  userId,
  displayName,
  roleID: 5,
  roleName: ROLES.PROJECT_TRANSLATOR,
});

function Wrapper({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createTestQueryClient);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe('the order of the project team (#663)', () => {
  // The API goes by username, and a Project-Level User's is a random code.
  it('sorts the team by the name on the screen, with numbers in order', async () => {
    server.use(
      http.get(usersUrl, () =>
        HttpResponse.json([
          person(1, 'Tablet 10'),
          person(2, 'bruno'),
          person(3, 'Tablet 2'),
          person(4, 'Ana'),
        ])
      )
    );
    const { result } = renderHook(() => useProjectUsers(5), { wrapper: Wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map(user => user.displayName)).toEqual([
      'Ana',
      'bruno',
      'Tablet 2',
      'Tablet 10',
    ]);
  });

  it('keeps that order when existing users join', async () => {
    server.use(
      http.get(usersUrl, () => HttpResponse.json([person(1, 'Tablet 2'), person(2, 'Tablet 10')])),
      http.post(`${usersUrl}/`, () => HttpResponse.json([person(3, 'Tablet 3')], { status: 201 }))
    );
    const { result } = renderHook(
      () => ({ team: useProjectUsers(5), add: useAddProjectUsers(5) }),
      { wrapper: Wrapper }
    );
    await waitFor(() => expect(result.current.team.isSuccess).toBe(true));

    result.current.add.mutate({ userIds: [3], roleName: ROLES.PROJECT_TRANSLATOR });

    await waitFor(() =>
      expect(result.current.team.data?.map(user => user.displayName)).toEqual([
        'Tablet 2',
        'Tablet 3',
        'Tablet 10',
      ])
    );
  });
});
