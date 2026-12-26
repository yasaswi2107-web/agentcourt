import { useCallback, useEffect, useRef, useState } from 'react';
import { BeyondRefunds } from './components/BeyondRefunds';
import { DemoTabs } from './components/DemoTabs';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Hero } from './components/Hero';
import { LiveAgent } from './components/LiveAgent';
import { LiveRefundAgent } from './components/LiveRefundAgent';
import { ProofSummary } from './components/ProofSummary';
import { ReplayBento } from './components/ReplayBento';
import { SecurityCard } from './components/SecurityCard';
import { SiteFooter } from './components/SiteFooter';
import { SiteHeader } from './components/SiteHeader';
import { TrialStory } from './components/TrialStory';
import { ALL_COURTS } from './content';
import { useGoldenTrial } from './hooks/useGoldenRun';
import { useLiveAgent } from './hooks/useLiveAgent';
import type { PolicyMode } from './lib/policy';

const EVIDENCE_HASHES = new Set(['#evidence', '#trial', '#live-agent', '#demo', '#security-card', '#replay']);

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export default function App() {
  const live = useLiveAgent();
  const { trial, error } = useGoldenTrial();
  const [activeTab, setActiveTab] = useState(0);
  const [compareSignal, setCompareSignal] = useState(0);
  const [evidenceOpen, setEvidenceOpen] = useState(() => EVIDENCE_HASHES.has(window.location.hash));
  const [ranCourts, setRanCourts] = useState<Set<PolicyMode>>(() => new Set());
  const runTimersRef = useRef<number[]>([]);

  useEffect(
    () => () => {
      for (const id of runTimersRef.current) window.clearTimeout(id);
      runTimersRef.current = [];
    },
    [],
  );

  // Auto-open Deep evidence when navigating to any anchor inside it.
  useEffect(() => {
    const syncHash = () => {
      if (EVIDENCE_HASHES.has(window.location.hash)) {
        setEvidenceOpen(true);
        const target = window.location.hash.slice(1);
        window.setTimeout(() => scrollToId(target), 40);
      }
    };
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  const markRun = useCallback((mode: PolicyMode) => {
    setRanCourts((prev) => {
      if (prev.has(mode)) return prev;
      const next = new Set(prev);
      next.add(mode);
      return next;
    });
  }, []);

  const runRemainingCourts = useCallback(() => {
    for (const id of runTimersRef.current) window.clearTimeout(id);
    runTimersRef.current = [];
    const remaining = ALL_COURTS.map((c) => c.mode).filter((m) => !ranCourts.has(m));
    remaining.forEach((mode, index) => {
      const id = window.setTimeout(() => markRun(mode), (index + 1) * 400);
      runTimersRef.current.push(id);
    });
  }, [ranCourts, markRun]);

  const openEvidence = useCallback(() => {
    setEvidenceOpen(true);
    window.setTimeout(() => scrollToId('evidence'), 30);
  }, []);

  const showLiveAgent = useCallback(() => {
    scrollToId('live-refund-agent');
  }, []);

  const step3Compare = useCallback(() => {
    setCompareSignal((n) => n + 1);
    scrollToId('results');
  }, []);

  const markStep1Courts = useCallback(() => {
    setRanCourts((prev) => {
      if (prev.has('format-only') && prev.has('order-aware')) return prev;
      const next = new Set(prev);
      next.add('format-only');
      next.add('order-aware');
      return next;
    });
  }, []);

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <SiteHeader onOpenEvidence={openEvidence} />
      <main id="main">
        <Hero
          trial={trial}
          trialError={error}
          onStep2Live={showLiveAgent}
          onStep3Compare={step3Compare}
          onTrialComplete={markStep1Courts}
        />
        <ErrorBoundary label="Live Refund Agent">
          <LiveRefundAgent />
        </ErrorBoundary>
        <ProofSummary compareSignal={compareSignal} />
        <ErrorBoundary label="Any tool">
          <BeyondRefunds />
        </ErrorBoundary>
        <section id="evidence" className="section">
          <div className="container">
            <details
              open={evidenceOpen}
              onToggle={(e) => setEvidenceOpen(e.currentTarget.open)}
            >
              <summary className="btn btn--secondary evidence__summary">
                Deep evidence (for technical judges)
              </summary>
              <div className="stack-lg evidence__body">
                <TrialStory trial={trial} ranCourts={ranCourts} onRunAll={runRemainingCourts} />
                <ErrorBoundary label="Choose the court">
                  <LiveAgent live={live} forgedCode={trial?.forgedCode} />
                </ErrorBoundary>
                <DemoTabs
                  live={live}
                  onShowLiveResults={() => {
                    setEvidenceOpen(true);
                    window.setTimeout(() => scrollToId('live-agent'), 30);
                  }}
                  activeTab={activeTab}
                  onTabChange={setActiveTab}
                />
                <ErrorBoundary label="Security Card">
                  <SecurityCard embedded />
                </ErrorBoundary>
                <ReplayBento embedded />
              </div>
            </details>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
