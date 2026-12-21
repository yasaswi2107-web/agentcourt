import { useEffect, useRef, useState } from 'react';

interface CountUpProps {
  value: number;
  /** When set, counts up from this value once on mount. */
  from?: number;
  duration?: number;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function CountUp({ value, from, duration = 300 }: CountUpProps) {
  const [display, setDisplay] = useState(from ?? value);
  const shown = useRef(from ?? value);
  const mounted = useRef(false);

  useEffect(() => {
    const start = shown.current;
    const ms = mounted.current ? duration : Math.max(duration, 700);
    mounted.current = true;
    let frame = 0;

    if (start === value || prefersReducedMotion()) {
      shown.current = value;
      frame = requestAnimationFrame(() => setDisplay(value));
      return () => cancelAnimationFrame(frame);
    }

    const t0 = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - t0) / ms);
      const next = Math.round(start + (value - start) * (1 - Math.pow(1 - progress, 3)));
      shown.current = next;
      setDisplay(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  return <span className="num">{display}</span>;
}

interface BeforeAfterProps {
  before: number;
  after: number;
  animateAfter?: boolean;
}

export function BeforeAfter({ before, after, animateAfter = true }: BeforeAfterProps) {
  return (
    <span className="ba">
      <CountUp value={before} />
      <span className="ba__arrow" aria-hidden="true">
        →
      </span>
      <span className="sr-only">to</span>
      <CountUp value={after} from={animateAfter ? before : undefined} />
    </span>
  );
}
