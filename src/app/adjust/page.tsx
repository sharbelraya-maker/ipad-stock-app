'use client';

import { Suspense } from 'react';
import { MovementEditor } from '@/components/MovementEditor';

export default function AdjustPage() {
  return (
    <Suspense>
      <MovementEditor type="ADJUSTMENT" />
    </Suspense>
  );
}
