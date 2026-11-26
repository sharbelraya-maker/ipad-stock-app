'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { MovementEditor } from '@/components/MovementEditor';
import { EditItemDetails } from '@/components/EditItemDetails';
import { Segmented } from '@/components/Common';

type Tab = 'count' | 'details';

function AdjustInner() {
  const params = useSearchParams();
  const router = useRouter();
  const tab: Tab = params.get('tab') === 'details' ? 'details' : 'count';
  const item = params.get('item');

  const setTab = (t: Tab) => {
    const q = new URLSearchParams();
    if (t === 'details') q.set('tab', 'details');
    if (item) q.set('item', item);
    const s = q.toString();
    router.replace(`/adjust/${s ? `?${s}` : ''}`);
  };

  const tabs = (
    <div className="mb-4">
      <Segmented<Tab>
        ariaLabel="What to adjust"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'count', label: 'Count (quantity)' },
          { value: 'details', label: 'Item details' },
        ]}
      />
    </div>
  );

  return tab === 'count' ? <MovementEditor key="count" type="ADJUSTMENT" tabs={tabs} /> : <EditItemDetails key="details" tabs={tabs} />;
}

export default function AdjustPage() {
  return (
    <Suspense>
      <AdjustInner />
    </Suspense>
  );
}
