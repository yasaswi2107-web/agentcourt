import { COURTS } from '../content';
import type { PolicyMode } from '../lib/policy';

interface CourtSelectorProps {
  value: PolicyMode;
  onChange: (mode: PolicyMode) => void;
  disabled?: boolean;
  compact?: boolean;
  label: string;
}

export function CourtSelector({ value, onChange, disabled = false, compact = false, label }: CourtSelectorProps) {
  return (
    <div className={compact ? 'court-grid court-grid--compact' : 'court-grid'} role="group" aria-label={label}>
      {COURTS.map((court) => {
        const active = court.mode === value;
        return (
          <button
            key={court.mode}
            type="button"
            className={active ? 'court-card is-active' : 'court-card'}
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(court.mode)}
          >
            <span className="court-card__top">
              <span className="court-card__numeral" aria-hidden="true">
                {court.numeral}
              </span>
              {active ? (
                <span className="label court-card__session">
                  <span className="pulse-dot" aria-hidden="true" />
                  In session
                </span>
              ) : null}
            </span>
            <span className="court-card__title">
              <span className="sr-only">Court {court.numeral}: </span>
              {court.title}
            </span>
            <span className="court-card__question">{court.question}</span>
          </button>
        );
      })}
    </div>
  );
}
