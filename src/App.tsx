import { useRef } from 'react';
import { DemoTabs } from './components/DemoTabs';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Hero } from './components/Hero';
import { LiveAgent } from './components/LiveAgent';
import { ReplayBento } from './components/ReplayBento';
import { SecurityCard } from './components/SecurityCard';
import { SiteFooter } from './components/SiteFooter';
import { SiteHeader } from './components/SiteHeader';
import { TrialStory } from './components/TrialStory';
import { useGoldenTrial } from './hooks/useGoldenRun';
import { useLiveAgent } from './hooks/useLiveAgent';

function showLiveResults() {
  document.getElementById('live-agent')?.scrollIntoView({ block: 'start' });
}

export default function App() {
  // One receipt counter for every engine run, mutated only inside event handlers (StrictMode-safe).
  const nextReceiptNumberRef = useRef(1);
  const live = useLiveAgent(nextReceiptNumberRef);
  const { trial, error } = useGoldenTrial();

  function tryDemo() {
    void live.loadGoldenRun(true);
    showLiveResults();
  }

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <SiteHeader />
      <main id="main">
        <Hero trial={trial} trialError={error} demoBusy={live.isRunning || live.loadingGolden} onTryDemo={tryDemo} />
        <TrialStory trial={trial} />
        <ErrorBoundary label="Choose the court">
          <LiveAgent live={live} forgedCode={trial?.forgedCode} />
        </ErrorBoundary>
        <ReplayBento />
        <ErrorBoundary label="Security Card">
          <SecurityCard />
        </ErrorBoundary>
        <DemoTabs nextReceiptNumberRef={nextReceiptNumberRef} live={live} onShowLiveResults={showLiveResults} />
      </main>
      <SiteFooter />
    </>
  );
}
