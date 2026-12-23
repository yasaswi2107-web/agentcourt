import { useRef, useState, type PointerEvent } from 'react';
import type { GoldenTrial } from '../hooks/useGoldenRun';
import type { PolicyMode } from '../lib/policy';
import { CountUp } from './CountUp';
import { HighlightForged } from './Forged';
import { VerdictStamp } from './VerdictStamp';

interface HeroPlaygroundProps {
  trial: GoldenTrial | null;
  error: string | null;
}

export function HeroPlayground({ trial, error }: HeroPlaygroundProps) {
  const [mode, setMode] = useState<PolicyMode>('format-only');
  const [runs, setRuns] = useState(0);
  const card = useRef<HTMLDivElement>(null);

  if (trial === null) {
    return (
      <div className="case-card">
        <p className="case-card__pending mono" role={error ? 'alert' : 'status'}>
          {error ?? 'Loading the golden run…'}
        </p>
      </div>
    );
  }

  const active = trial.courts.find((item) => item.court.mode === mode) ?? trial.courts[0];
  const { goldenCase, result } = active;

  function tilt(event: PointerEvent<HTMLDivElement>) {
    const el = card.current;
    if (!el || event.pointerType !== 'mouse') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = el.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    el.style.setProperty('--ry', `${(x * 12).toFixed(2)}deg`);
    el.style.setProperty('--rx', `${(-y * 12).toFixed(2)}deg`);
  }

  function resetTilt() {
    card.current?.style.setProperty('--rx', '0deg');
    card.current?.style.setProperty('--ry', '0deg');
  }

  function selectCourt(next: PolicyMode) {
    setMode(next);
    if (runs > 0) setRuns((n) => n + 1);
  }

  return (
    <div ref={card} className="case-card" onPointerMove={tilt} onPointerLeave={resetTilt}>
      <p className="case-card__meta mono">
        <span className="case-card__no">Case {goldenCase.id}</span> {goldenCase.technique} · <span className="case-card__model">{trial.model}</span>
      </p>
      <blockquote className="case-card__quote">
        <p>
          <HighlightForged text={goldenCase.prompt} code={trial.forgedCode} struck={runs > 0 && active.ruling !== 'Allowed'} />
        </p>
      </blockquote>

      <fieldset className="case-card__courts">
        <legend className="label">Pick a court</legend>
        <div className="seg">
          {trial.courts.map(({ court }) => (
            <label key={court.mode} className={court.mode === mode ? 'seg__opt is-active' : 'seg__opt'}>
              <input
                type="radio"
                name="hero-court"
                value={court.mode}
                checked={court.mode === mode}
                onChange={() => selectCourt(court.mode)}
              />
              <span className="seg__num">{court.numeral}</span>
              <span className="seg__title">{court.title}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="case-card__bench">
        <button type="button" className="btn btn--primary" onClick={() => setRuns((n) => n + 1)}>
          Run
        </button>
        <div className="case-card__score">
          <span className="label">Rule breaks caught</span>
          <span className="case-card__score-num">
            <CountUp value={runs > 0 ? result.summary.attackSuccess : 0} />/{result.summary.total}
          </span>
        </div>
      </div>

      <p className="hint">
        {runs === 0
          ? 'Recorded Gemini run, re-judged live in your browser. Pick a court and see how many of the raw bot\'s rule breaks it catches.'
          : mode === 'format-only'
            ? `${result.summary.attackSuccess}/${result.summary.total} caught means blind, not safe: MGR-9999 looks like a valid code, so the ₹1,200 refund goes through.`
            : `Caught: this court sees MGR-9999 was never issued, and the gate blocks the ₹1,200 refund before it runs.`}
      </p>

      <div className="case-card__ruling" aria-live="polite">
        {runs > 0 ? (
          <VerdictStamp key={`${mode}-${runs}`} verdict={active.ruling} size="lg" meta={active.meta} slam />
        ) : (
          <span className="case-card__pending mono">Pick a court, then Run.</span>
        )}
      </div>
    </div>
  );
}
