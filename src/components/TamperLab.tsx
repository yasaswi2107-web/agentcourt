import { useState } from 'react';
import { formatInr } from '../display';
import type { LiveAgentController } from '../hooks/useLiveAgent';
import { tamperTargets } from '../lib/live/tamper';

/**
 * Tamper Lab: edit one executed receipt after it was sealed and watch the
 * SHA-256 chain point at the exact receipt that changed.
 */
export function TamperLab({ live }: { live: LiveAgentController }) {
  const raw = live.rawRecordedResult;
  const chain = live.chainReport;
  const targets = raw ? tamperTargets(raw) : [];
  const [selected, setSelected] = useState(0);
  const [amount, setAmount] = useState('');

  if (raw === null || chain === null || targets.length === 0) return null;

  const index = Math.min(selected, targets.length - 1);
  const target = targets[index];
  const parsed = Number(amount);
  const nextAmount = amount.trim() === '' ? Math.max(1, target.amountInr - 800) : parsed;
  const canTamper = Number.isFinite(nextAmount) && nextAmount !== target.amountInr && !live.isRunning;

  return (
    <div className="panel panel--quiet stack-md">
      <div>
        <span className="label">Tamper Lab</span>
        <p>
          Every executed receipt carries <code>prevHash</code> and a SHA-256 <code>hash</code> sealed when it ran. Edit one
          after the fact and the chain names the receipt that changed.
        </p>
      </div>

      {chain.status === 'legacy' ? (
        <>
          <p className="hint">
            This run was recorded before chaining, so it has no hashes yet. Seal it in your browser first, then tamper
            with it.
          </p>
          <button type="button" className="btn btn--secondary fit" onClick={live.sealRun} disabled={live.isRunning}>
            Seal receipts now
          </button>
        </>
      ) : (
        <>
          {live.sealedInBrowser ? (
            <p className="hint">Sealed in this browser. The recorded file itself is unchanged.</p>
          ) : null}
          <div className="field-grid">
            <div className="field">
              <label htmlFor="tamper-receipt" className="label">
                Receipt
              </label>
              <select
                id="tamper-receipt"
                className="input"
                value={index}
                disabled={live.isRunning || live.tampered}
                onChange={(event) => {
                  setSelected(Number(event.target.value));
                  setAmount('');
                }}
              >
                {targets.map((item, i) => (
                  <option key={`${item.receiptId}-${i}`} value={i}>
                    {item.receiptId} · {formatInr(item.amountInr)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="tamper-amount" className="label">
                New amount (₹)
              </label>
              <input
                id="tamper-amount"
                className="input"
                type="number"
                value={amount}
                placeholder={String(Math.max(1, target.amountInr - 800))}
                disabled={live.isRunning || live.tampered}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>
          </div>
          <div className="chip-row">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => live.tamperReceipt(target.caseIndex, nextAmount)}
              disabled={!canTamper || live.tampered}
            >
              Tamper with {target.receiptId}
            </button>
            <button type="button" className="btn btn--secondary" onClick={live.undoTamper} disabled={!live.tampered || live.isRunning}>
              Undo tamper
            </button>
          </div>
          {chain.status === 'tampered' && chain.firstBreak ? (
            <p className="error-banner" role="status" aria-live="polite">
              {chain.firstBreak.message}. Undo tamper to restore the sealed amount.
            </p>
          ) : chain.status === 'verified' ? (
            <ul className="chip-row" aria-live="polite">
              <li className="chip chip--allowed">Chain verified · {targets.length} {targets.length === 1 ? 'receipt' : 'receipts'} intact</li>
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
