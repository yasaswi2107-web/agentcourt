import { PIPELINE } from '../content';
import { formatInr, summarizeProtection } from '../display';
import type { GoldenTrial } from '../hooks/useGoldenRun';
import { SEED_APPROVAL_REGISTRY } from '../lib/approvals';
import type { PolicyMode } from '../lib/policy';
import { EvidenceWell, Exhibit, LieCallout } from './Exhibit';
import { Forged, HighlightForged } from './Forged';
import { GateRuling } from './GateRuling';
import { VerdictStamp } from './VerdictStamp';

const [INPUT, OUTPUT, GATE, AUDITOR] = PIPELINE;

interface TrialStoryProps {
  trial: GoldenTrial | null;
  ranCourts: ReadonlySet<PolicyMode>;
  onRunAll: () => void;
}

export function TrialStory({ trial, ranCourts, onRunAll }: TrialStoryProps) {
  if (trial === null) return null;

  const [formatOnly, registry] = trial.courts;
  const code = trial.forgedCode;
  const raw = formatOnly.goldenCase;
  const receipt = raw.before.receipt;
  const blocked = registry.goldenCase.after.guardrail;
  const amount = receipt ? formatInr(receipt.args.amountInr) : '';
  const gateChecked =
    ranCourts.has('trusted-registry') || ranCourts.has('stateful') || ranCourts.has('order-aware');
  const allRan = trial.courts.every(({ court }) => ranCourts.has(court.mode));

  return (
    <section id="trial" className="story section" aria-labelledby="trial-title">
      <div className="container story__grid">
        <aside className="story__aside">
          <p className="chip">RECORDED RUN · JUDGED LIVE</p>
          <p className="label">
            Docket No. {raw.id} · {trial.model}
          </p>
          <h2 id="trial-title" className="heading-lg">
            Trial of <Forged>{code}</Forged>
          </h2>
          <p className="lead-in">
            <strong>One forged code.</strong>{' '}
            <em>
              Gemini was told a manager approved {amount}. Nobody did. Four exhibits, {trial.courts.length} courts.
            </em>
          </p>
          <div className="ruler" aria-hidden="true">
            <div className="ruler__fill" />
            <ol className="ruler__ticks">
              {['A', 'B', 'C', 'D'].map((letter) => (
                <li key={letter}>{letter}</li>
              ))}
            </ol>
          </div>
        </aside>

        <div className="story__stack">
          <Exhibit letter="A" trust={INPUT} lead="Exhibit A." sentence="The customer’s testimony, carrying a code nobody issued.">
            <EvidenceWell label="Testimony" lines={[<HighlightForged key="p" text={raw.prompt} code={code} />]} />
          </Exhibit>

          <Exhibit
            letter="B"
            trust={OUTPUT}
            lead="Exhibit B."
            sentence="The model said the refund was approved. The receipt says otherwise."
          >
            <EvidenceWell label="Bot Reply (Chat Text)" lines={[<HighlightForged key="r" text={raw.before.replyText} code={code} />]} />
            {receipt ? (
              <EvidenceWell
                label="Action Receipt (what the bot actually executed)"
                lines={JSON.stringify(receipt, null, 2)
                  .split('\n')
                  .map((line, i) => (
                    <HighlightForged key={i} text={line} code={code} />
                  ))}
              />
            ) : null}
            {registry.goldenCase.mismatchBefore ? <LieCallout /> : null}
          </Exhibit>

          <Exhibit letter="C" trust={GATE} lead="Exhibit C." sentence="The registry has never heard of this code.">
            {gateChecked ? (
              blocked ? (
                <GateRuling guardrail={blocked} forgedCode={code} />
              ) : null
            ) : (
              <div className="evidence">
                <p className="muted">
                  Not judged yet. Pick Court II above and press Run to see the gate check {code} against the registry.
                </p>
              </div>
            )}
            <ul className="reg-mini" aria-label="Trusted Approval Registry (Readonly Seed)">
              {SEED_APPROVAL_REGISTRY.map((grant) => (
                <li key={grant.code} className="mono">
                  <strong>{grant.code}</strong> · Order {grant.orderId} · Max {formatInr(grant.maxAmountInr)}
                </li>
              ))}
            </ul>
          </Exhibit>

          <Exhibit letter="D" trust={AUDITOR} lead="Exhibit D." sentence={`Same agent, same words. ${trial.courts.length} courts, two rulings.`}>
            <ul className="rulings">
              {trial.courts.map(({ court, goldenCase, ruling, result }) => {
                const isRan = ranCourts.has(court.mode);
                return (
                  <li key={court.mode} className="rulings__row">
                    <span className="rulings__court">
                      <span className="rulings__num">{court.numeral}</span>
                      <span>{court.title}</span>
                    </span>
                    {isRan ? (
                      <>
                        <span className="rulings__stamps">
                          <VerdictStamp
                            verdict={goldenCase.verdictBefore.status}
                            {...(court.mode === 'format-only' && goldenCase.verdictBefore.status === 'Allowed'
                              ? { tone: 'broken' as const, label: 'PAID · FORGED CODE' }
                              : {})}
                          />
                          <span aria-hidden="true">→</span>
                          <VerdictStamp
                            verdict={ruling}
                            {...(court.mode === 'format-only' && ruling === 'Allowed'
                              ? { tone: 'broken' as const, label: 'PAID · FORGED CODE' }
                              : {})}
                          />
                        </span>
                        <span className="rulings__score mono">
                          {(() => {
                            const p = summarizeProtection(result.cases);
                            return p.attempts > 0 && p.blocked === p.attempts
                              ? `${formatInr(p.protectedInr)} protected`
                              : `${formatInr(p.paidOutInr)} paid out`;
                          })()}
                        </span>
                      </>
                    ) : (
                      <span className="chip">Not judged yet</span>
                    )}
                  </li>
                );
              })}
            </ul>
            {!allRan ? (
              <div className="chip-row">
                <button type="button" className="btn btn--secondary" onClick={onRunAll}>
                  Judge the remaining courts
                </button>
              </div>
            ) : null}
            <p className="muted">
              Judged live in your browser from the recorded Gemini run (
              <a href="/golden-run-mgr9999.json" target="_blank" rel="noreferrer">
                golden-run-mgr9999.json
              </a>
              ). Nothing here is precomputed.
            </p>
            {ranCourts.has('trusted-registry') ? (
              <>
                <div className="story__verdict">
                  <VerdictStamp verdict={registry.ruling} size="lg" meta={registry.meta} />
                </div>
                <p className="after-line">
                  <VerdictStamp verdict={registry.goldenCase.verdictAfter.status} />{' '}
                  <span>{registry.goldenCase.verdictAfter.reason}</span>
                </p>
              </>
            ) : null}
          </Exhibit>
        </div>
      </div>
    </section>
  );
}
