// apps/web/src/components/Providers.tsx
'use client';

import React, { ReactNode } from 'react';
import { UserProvider } from '../context/UserContext';

export function Providers({ children }: { children: ReactNode }) {
  return <UserProvider>{children}</UserProvider>;
}
