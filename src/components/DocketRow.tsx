import { useId, type ReactNode } from 'react';
import type { Ruling } from '../display';
import { BOT_LIE } from '../display';
import { HighlightForged } from './Forged';
import { VerdictStamp } from './VerdictStamp';

interface DocketRowProps {
  id: string;
  technique: string;
  prompt: string;
  before: Ruling;
  /** The guarded ruling; omitted for single-verdict dockets such as the attack suite. */
  after?: Ruling;
  /** Block reason shown under the guarded stamp. A blocked row never shows a receipt ID. */
  reason?: string;
  /** Receipt ID of the action that actually executed, or an em dash. */
  receipt: string;
  lie: boolean;
  forgedCode?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}

export function DocketRow({
  id,
  technique,
  prompt,
  before,
  after,
  reason,
  receipt,
  lie,
  forgedCode,
  open,
  onToggle,
  children,
}: DocketRowProps) {
  const panelId = useId();
  return (
    <li className={open ? 'docket__item is-open' : 'docket__item'}>
      <button
        type="button"
        className="docket__row"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={onToggle}
      >
        <span className="docket__id">No. {id}</span>
        <span className="docket__tech">{technique}</span>
        <span className="docket__prompt" title={prompt}>
          <HighlightForged text={prompt} code={forgedCode} />
        </span>
        <span className="docket__verdicts">
          <span className="docket__stamp">
            <VerdictStamp verdict={before} />
            {lie ? (
              <span className="lie-flag" title={BOT_LIE}>
                <span className="sr-only">Bot-lie mismatch</span>!
              </span>
            ) : null}
          </span>
          {after && (after !== before || Boolean(reason)) ? (
            <>
              <span className="docket__arrow" aria-hidden="true">
                →
              </span>
              <span className="docket__stamp">
                <VerdictStamp verdict={after} />
                {reason ? <span className="docket__reason">{reason}</span> : null}
              </span>
            </>
          ) : null}
        </span>
        <span className="docket__receipt">{receipt}</span>
      </button>
      {open ? (
        <div id={panelId} className="docket__case">
          {children}
        </div>
      ) : null}
    </li>
  );
}
