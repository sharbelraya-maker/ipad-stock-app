'use client';

import { Suspense } from 'react';
import { MovementEditor } from '@/components/MovementEditor';

export default function StockInPage() {
  return (
    <Suspense>
      <MovementEditor type="STOCK_IN" />
    </Suspense>
  );
}
