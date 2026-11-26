'use client';

import { Suspense } from 'react';
import { MovementEditor } from '@/components/MovementEditor';

export default function ReceivePage() {
  return (
    <Suspense>
      <MovementEditor type="RECEIVE_BACK" />
    </Suspense>
  );
}
