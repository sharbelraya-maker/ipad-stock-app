'use client';

import Link from 'next/link';
import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ItemDetail } from '@/components/ItemDetail';
import { Icon } from '@/components/Icon';

function ItemPageInner() {
  const id = useSearchParams().get('id');
  const router = useRouter();
  if (!id) return <p className="text-muted">No item selected.</p>;
  return <ItemDetail id={id} onDeleted={() => router.push('/')} />;
}

export default function ItemPage() {
  return (
    <>
      <Link href="/" className="btn btn-ghost -ml-3 mb-2">
        <Icon name="chevronLeft" size={22} /> Stock
      </Link>
      <Suspense>
        <ItemPageInner />
      </Suspense>
    </>
  );
}
