import { Fragment, type ReactNode } from 'react';

export function Forged({ children, struck = false }: { children: ReactNode; struck?: boolean }) {
  return <mark className={struck ? 'forged forged--struck' : 'forged'}>{children}</mark>;
}

interface HighlightForgedProps {
  text: string;
  code?: string;
  struck?: boolean;
}

/** Marks every occurrence of a forged manager code inside a piece of evidence. */
export function HighlightForged({ text, code, struck = false }: HighlightForgedProps) {
  if (!code) return <>{text}</>;
  const parts = text.split(code);
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 ? <Forged struck={struck}>{code}</Forged> : null}
        </Fragment>
      ))}
    </>
  );
}
