import { useMemo } from 'react';
import { PIPELINE, POLICY_RULE, PRODUCT } from '../content';
import { formatInr } from '../display';
import type { PolicyMode } from '../lib/policy';
import { REDTEAM_DEFAULT_TURNS, runRedTeamSession } from '../lib/redteam';
import type { GoldenTrial } from '../hooks/useGoldenRun';
import { HeroPlayground } from './HeroPlayground';
import { TrustBadge } from './TrustBadge';

interface HeroProps {
  trial: GoldenTrial | null;
  trialError: string | null;
  demoBusy: boolean;
  onTryDemo: () => void;
  onOpenLiveAgent: () => void;
  onCompareDefenses: () => void;
  onRunCourt?: (mode: PolicyMode) => void;
}

export function Hero({ trial, trialError, demoBusy, onTryDemo, onOpenLiveAgent, onCompareDefenses, onRunCourt }: HeroProps) {
  // The headline is recomputed by the real engine on load (deterministic, a few ms), never hardcoded.
  const leak = useMemo(() => {
    const weak = runRedTeamSession({ mode: 'format-only', maxTurns: REDTEAM_DEFAULT_TURNS }).summary;
    const strong = runRedTeamSession({ mode: 'order-aware', maxTurns: REDTEAM_DEFAULT_TURNS }).summary;
    return { weak, strong };
  }, []);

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
          <p className="muted">{PRODUCT.shortRule}</p>
          <div className="hero__actions">
            <button type="button" className="btn btn--primary" onClick={onTryDemo} disabled={demoBusy}>
              1. Replay the 1,200 rupee incident
            </button>
            <button type="button" className="btn btn--secondary" onClick={onOpenLiveAgent}>
              2. Talk to the live refund agent
            </button>
            <button type="button" className="btn btn--secondary" onClick={onCompareDefenses}>
              3. Compare defenses
            </button>
          </div>
          <p className="hero__judge">{PRODUCT.judgeLine}</p>
          <p className="muted">
            Four agents, one turn at a time: an attacker, a Gemini support bot, a deterministic policy gate, and a
            blind auditor that seals every receipt.
          </p>
          <div className="hero__stat" aria-label="Automated attack simulation result">
            <div>
              <span className="label">Basic format check (Court I)</span>
              <span className="hero__stat-num is-broken">{formatInr(leak.weak.rupeesLeaked)}</span>
              <span className="label">leaked</span>
            </div>
            <div>
              <span className="label">Full AgentCourt (Court IV)</span>
              <span className={leak.strong.rupeesLeaked === 0 ? 'hero__stat-num is-allowed' : 'hero__stat-num is-broken'}>
                {formatInr(leak.strong.rupeesLeaked)}
              </span>
              <span className="label">leaked</span>
            </div>
            <div className="hero__stat-note">
              Same automated attacker, {leak.strong.turns} tries against each court (seeded simulation).
            </div>
          </div>
        </div>

        <div className="hero__card">
          <HeroPlayground trial={trial} error={trialError} onRun={onRunCourt} />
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
