import { useCallback, useEffect, useRef, useState } from 'react';
import { BeyondRefunds } from './components/BeyondRefunds';
import { DemoTabs } from './components/DemoTabs';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HeldoutTable } from './components/HeldoutTable';
import { Hero } from './components/Hero';
import { LiveAgent } from './components/LiveAgent';
import { LiveRefundAgent } from './components/LiveRefundAgent';
import { ReplayBento } from './components/ReplayBento';
import { SecurityCard } from './components/SecurityCard';
import { SiteFooter } from './components/SiteFooter';
import { SiteHeader } from './components/SiteHeader';
import { TrialStory } from './components/TrialStory';
import { ALL_COURTS } from './content';
import { useGoldenTrial } from './hooks/useGoldenRun';
import { useLiveAgent } from './hooks/useLiveAgent';
import type { PolicyMode } from './lib/policy';

const REDTEAM_TAB_INDEX = 3;

function showLiveResults() {
  document.getElementById('live-agent')?.scrollIntoView({ block: 'start' });
}

function showServerAgent() {
  document.getElementById('live-refund-agent')?.scrollIntoView({ block: 'start' });
}

export default function App() {
  // Every run numbers its own receipts from R-001, so tabs never bleed IDs into each other.
  const live = useLiveAgent();
  const { trial, error } = useGoldenTrial();
  const [activeTab, setActiveTab] = useState(0);
  const [autoCompareSignal, setAutoCompareSignal] = useState(0);
  const [ranCourts, setRanCourts] = useState<Set<PolicyMode>>(() => new Set());
  const runTimersRef = useRef<number[]>([]);

  useEffect(
    () => () => {
      for (const id of runTimersRef.current) window.clearTimeout(id);
      runTimersRef.current = [];
    },
    [],
  );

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

  function tryDemo() {
    void live.loadGoldenRun(true);
    showLiveResults();
  }

  function compareDefenses() {
    setActiveTab(REDTEAM_TAB_INDEX);
    setAutoCompareSignal((n) => n + 1);
  }

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <SiteHeader />
      <main id="main">
        <Hero
          trial={trial}
          trialError={error}
          demoBusy={live.isRunning || live.loadingGolden}
          onTryDemo={tryDemo}
          onOpenLiveAgent={showServerAgent}
          onCompareDefenses={compareDefenses}
          onRunCourt={markRun}
        />
        <TrialStory trial={trial} ranCourts={ranCourts} onRunAll={runRemainingCourts} />
        <ErrorBoundary label="Choose the court">
          <LiveAgent live={live} forgedCode={trial?.forgedCode} />
        </ErrorBoundary>
        <ErrorBoundary label="Live Refund Agent">
          <LiveRefundAgent />
        </ErrorBoundary>
        <HeldoutTable />
        <ErrorBoundary label="Any tool">
          <BeyondRefunds />
        </ErrorBoundary>
        <DemoTabs
          live={live}
          onShowLiveResults={showLiveResults}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          autoCompareSignal={autoCompareSignal}
        />
        <section id="evidence" className="section">
          <div className="container">
            <details>
              <summary className="btn btn--secondary evidence__summary">
                More evidence: Security Card and Before &amp; After replay (per-court test suites)
              </summary>
              <div className="stack-lg">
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
