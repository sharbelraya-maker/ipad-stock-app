'use client';

import { Suspense } from 'react';
import { MovementEditor } from '@/components/MovementEditor';
import { PinGate } from '@/components/PinGate';

export default function TransferPage() {
  return (
    <PinGate screen="Transfer out">
      <Suspense>
        <MovementEditor type="TRANSFER_OUT" />
      </Suspense>
    </PinGate>
  );
}
