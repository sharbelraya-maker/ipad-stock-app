'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDate, formatDateTime, money, num } from '@/lib/format';
import { noteRows, noteTitle } from '@/lib/deliveryNote';
import type { MovementDetail } from '@/lib/types';

/**
 * The A4 transfer note sent to the shop with the goods. Hidden on screen; when the page
 * is printed it is the only thing on the paper (see `.print-root` in globals.css).
 * Rendered into <body> so the app's menus and layout don't print.
 */
export function DeliveryNote({ m }: { m: MovementDetail }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.body), []);
  if (!host) return null;

  const { rows, pieces, total } = noteRows(m);
  return createPortal(
    <div className="print-root" data-testid="delivery-note">
      <div className="dn">
        <header className="dn-head">
          <div>
            <h1>Transfer note</h1>
            <p className="dn-sub">Goods sent from the main warehouse</p>
          </div>
          <table className="dn-meta">
            <tbody>
              <tr><th>No.</th><td>{m.number}</td></tr>
              <tr><th>Date</th><td>{formatDate(m.date)}</td></tr>
              <tr><th>Printed</th><td>{formatDateTime(new Date().toISOString())}</td></tr>
            </tbody>
          </table>
        </header>

        {m.voided_at && <p className="dn-void">VOIDED — this transfer was cancelled on {formatDateTime(m.voided_at)}</p>}

        <section className="dn-parties">
          <div><span>From</span><b>Main warehouse</b></div>
          <div><span>To</span><b>{m.shops?.name ?? '—'}</b></div>
          {m.note && <div className="dn-note"><span>Note</span><b>{m.note}</b></div>}
        </section>

        <table className="dn-lines">
          <thead>
            <tr>
              <th className="n">#</th>
              <th>Code</th>
              <th>Color</th>
              <th>Description</th>
              <th className="r">Qty</th>
              <th className="r">Unit price</th>
              <th className="r">Value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.n}>
                <td className="n">{r.n}</td>
                <td className="b">{r.code}</td>
                <td>{r.color}</td>
                <td>{r.description}</td>
                <td className="r b">{num(r.qty)}</td>
                <td className="r">{money(r.price)}</td>
                <td className="r">{money(r.value)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4} className="r">Total · {num(rows.length)} {rows.length === 1 ? 'line' : 'lines'}</td>
              <td className="r b" data-testid="note-pieces">{num(pieces)}</td>
              <td />
              <td className="r b" data-testid="note-total">{money(total)}</td>
            </tr>
          </tfoot>
        </table>
        <p className="dn-small">Prices are selling prices in USD at the time of the transfer.</p>

        <section className="dn-sign">
          {['Sent by', 'Received by'].map((who) => (
            <div key={who}>
              <h2>{who}</h2>
              <p>Name <span /></p>
              <p>Signature <span /></p>
              <p>Date <span /></p>
            </div>
          ))}
        </section>
        <p className="dn-small dn-foot">{noteTitle(m)}</p>
      </div>
    </div>,
    host,
  );
}

/** Opens the print dialog (iPad: Print, or Save to Files as PDF) with a useful file name. */
export function printNote(m: Pick<MovementDetail, 'number' | 'date' | 'shops'>) {
  const old = document.title;
  const restore = () => {
    document.title = old;
    window.removeEventListener('afterprint', restore);
  };
  document.title = noteTitle(m);
  window.addEventListener('afterprint', restore);
  setTimeout(restore, 60_000);
  window.print();
}
