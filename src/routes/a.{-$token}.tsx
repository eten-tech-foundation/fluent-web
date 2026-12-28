import { createFileRoute } from '@tanstack/react-router';

import { AccessLinkPage } from '@/features/auth/AccessLinkPage';

// The token is optional because the page takes it out of the address and stays open.
export const Route = createFileRoute('/a/{-$token}')({
  component: AccessLinkPage,
});
