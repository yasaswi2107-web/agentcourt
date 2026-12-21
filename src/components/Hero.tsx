import { PIPELINE, POLICY_RULE, PRODUCT } from '../content';
import type { GoldenTrial } from '../hooks/useGoldenRun';
import { HeroPlayground } from './HeroPlayground';
import { TrustBadge } from './TrustBadge';

interface HeroProps {
  trial: GoldenTrial | null;
  trialError: string | null;
  demoBusy: boolean;
  onTryDemo: () => void;
}

export function Hero({ trial, trialError, demoBusy, onTryDemo }: HeroProps) {
  return (
    <section id="top" className="hero" aria-labelledby="hero-title">
      <div className="container grid">
        <div className="hero__copy">
          <p className="label">{PRODUCT.eyebrow}</p>
          <h1 id="hero-title" className="wordmark">
            {PRODUCT.name}
          </h1>
          <p className="lead-in lead-in--hero">
            <strong>{PRODUCT.pitch}</strong> <em>{PRODUCT.tagline}</em>
          </p>
          <div className="hero__actions">
            <button type="button" className="btn btn--primary" onClick={onTryDemo} disabled={demoBusy}>
              Try the demo
            </button>
            <a href={PRODUCT.sourceUrl} className="btn btn--secondary" target="_blank" rel="noreferrer">
              View source
            </a>
          </div>
          <p className="hero__judge">{PRODUCT.judgeLine}</p>
        </div>

        <div className="hero__card">
          <HeroPlayground trial={trial} error={trialError} />
        </div>

        <div className="hero__footer">
          <div className="policy">
            <span className="label">Refund Policy Rule</span>
            <p>{POLICY_RULE}</p>
          </div>
          <ol className="pipeline" aria-label="Trust pipeline">
            {PIPELINE.map((stage, i) => (
              <li key={stage.kind}>
                <TrustBadge kind={stage.kind} label={stage.label} />
                {i < PIPELINE.length - 1 ? (
                  <span className="pipeline__arrow" aria-hidden="true">
                    →
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
