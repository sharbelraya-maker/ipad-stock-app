'use client';

import { Suspense } from 'react';
import { MovementEditor } from '@/components/MovementEditor';
import { PinGate } from '@/components/PinGate';

export default function ReceivePage() {
  return (
    <PinGate screen="Receive back">
      <Suspense>
        <MovementEditor type="RECEIVE_BACK" />
      </Suspense>
    </PinGate>
  );
}
