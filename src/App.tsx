import { useState } from 'react';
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
import { useGoldenTrial } from './hooks/useGoldenRun';
import { useLiveAgent } from './hooks/useLiveAgent';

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

  function tryDemo() {
    void live.loadGoldenRun(true);
    showLiveResults();
  }

  function compareDefenses() {
    setActiveTab(REDTEAM_TAB_INDEX);
    setAutoCompareSignal((n) => n + 1);
    document.getElementById('demo')?.scrollIntoView({ block: 'start' });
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
        />
        <HeldoutTable />
        <ErrorBoundary label="Security Card">
          <SecurityCard />
        </ErrorBoundary>
        <ErrorBoundary label="Live Refund Agent">
          <LiveRefundAgent />
        </ErrorBoundary>
        <TrialStory trial={trial} />
        <ErrorBoundary label="Choose the court">
          <LiveAgent live={live} forgedCode={trial?.forgedCode} />
        </ErrorBoundary>
        <ReplayBento />
        <DemoTabs
          live={live}
          onShowLiveResults={showLiveResults}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          autoCompareSignal={autoCompareSignal}
        />
      </main>
      <SiteFooter />
    </>
  );
}
