import { type ReactNode } from 'react';

import { TriangleAlert } from 'lucide-react';

/** A red warning beside what went wrong. Screen readers say it as soon as it shows. */
export function ErrorNotice({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div className='flex items-start gap-1.5 text-sm text-red-500' id={id} role='alert'>
      <TriangleAlert className='mt-0.5 h-4 w-4 shrink-0' />
      <span className='wrap-anywhere'>{children}</span>
    </div>
  );
}
