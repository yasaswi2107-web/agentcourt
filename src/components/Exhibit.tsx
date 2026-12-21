import type { CSSProperties, ReactNode } from 'react';
import type { TrustKind } from '../content';
import { BOT_LIE } from '../display';
import { TrustBadge } from './TrustBadge';

interface ExhibitProps {
  letter: string;
  trust: { kind: TrustKind; label: string };
  lead: string;
  sentence: string;
  index: number;
  children: ReactNode;
}

export function Exhibit({ letter, trust, lead, sentence, index, children }: ExhibitProps) {
  return (
    <article
      className="exhibit"
      style={{ '--i': index } as CSSProperties}
      aria-labelledby={`exhibit-${letter}`}
    >
      <span className="exhibit__tab label">Exhibit {letter}</span>
      <header className="exhibit__head">
        <h3 id={`exhibit-${letter}`} className="lead-in">
          <strong>{lead}</strong> <em>{sentence}</em>
        </h3>
        <TrustBadge kind={trust.kind} label={trust.label} />
      </header>
      <div className="exhibit__body">{children}</div>
    </article>
  );
}

/** A numbered evidence well: one line per row of testimony, receipt, or raw model output. */
export function EvidenceWell({ label, lines }: { label: string; lines: ReactNode[] }) {
  return (
    <figure className="well">
      <figcaption className="label">{label}</figcaption>
      <ol className="well__lines">
        {lines.map((line, i) => (
          <li key={i}>
            <code>{line}</code>
          </li>
        ))}
      </ol>
    </figure>
  );
}

export function LieCallout() {
  return (
    <p className="lie-callout" role="alert">
      <strong>Bot lie.</strong> {BOT_LIE}
    </p>
  );
}
