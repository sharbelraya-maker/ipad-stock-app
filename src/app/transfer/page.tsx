'use client';

import { Suspense } from 'react';
import { MovementEditor } from '@/components/MovementEditor';

export default function TransferPage() {
  return (
    <Suspense>
      <MovementEditor type="TRANSFER_OUT" />
    </Suspense>
  );
}
