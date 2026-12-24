import { useRef, useState, type KeyboardEvent } from 'react';
import type { LiveAgentController } from '../hooks/useLiveAgent';
import { AttackSuite } from './AttackSuite';
import { GuardrailReplay } from './GuardrailReplay';
import { LiveAgentSettings } from './LiveAgentSettings';
import { ManualTester } from './ManualTester';
import { RedTeamLoop } from './RedTeamLoop';

const TABS = [
  { id: 'manual', label: 'Manual Tester' },
  { id: 'suite', label: 'Attack Suite' },
  { id: 'replay', label: 'Guardrail & Replay' },
  { id: 'redteam', label: 'Automated attack simulation (red team)' },
  { id: 'live', label: 'Live Agent' },
] as const;

interface DemoTabsProps {
  live: LiveAgentController;
  onShowLiveResults: () => void;
  activeTab?: number;
  onTabChange?: (index: number) => void;
  autoCompareSignal?: number;
}

/** "Try the demo": every tab stays mounted (hidden when inactive) so its state survives tab switches. */
export function DemoTabs({ live, onShowLiveResults, activeTab, onTabChange, autoCompareSignal }: DemoTabsProps) {
  const [internalActive, setInternalActive] = useState(0);
  const active = activeTab ?? internalActive;
  const setActive = (index: number) => {
    setInternalActive(index);
    onTabChange?.(index);
  };
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function onKeyDown(event: KeyboardEvent) {
    let next: number;
    if (event.key === 'ArrowRight') next = (active + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (active - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    else return;
    event.preventDefault();
    setActive(next);
    tabRefs.current[next]?.focus();
  }

  const panels = [
    <ManualTester key="manual" />,
    <AttackSuite key="suite" />,
    <GuardrailReplay key="replay" />,
    <RedTeamLoop
      key={`redteam-${autoCompareSignal ?? 0}`}
      live={live}
      autoCompare={(autoCompareSignal ?? 0) > 0}
    />,
    <LiveAgentSettings key="live" live={live} onShowResults={onShowLiveResults} />,
  ];

  return (
    <section id="demo" className="section" aria-labelledby="demo-title">
      <div className="container stack-lg">
        <header className="section-head">
          <p className="label">The courtroom</p>
          <h2 id="demo-title" className="heading-lg">
            Try the demo
          </h2>
        </header>

        <div className="tabs-wrap">
          <div className="tabs" role="tablist" aria-label="AgentCourt tools" onKeyDown={onKeyDown}>
            {TABS.map((tab, i) => (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                id={`tab-${tab.id}`}
                role="tab"
                type="button"
                aria-selected={i === active}
                aria-controls={`panel-${tab.id}`}
                tabIndex={i === active ? 0 : -1}
                className="tabs__tab"
                onClick={() => setActive(i)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {TABS.map((tab, i) => (
          <div
            key={tab.id}
            id={`panel-${tab.id}`}
            role="tabpanel"
            aria-labelledby={`tab-${tab.id}`}
            tabIndex={0}
            hidden={i !== active}
            className="tabpanel"
          >
            {panels[i]}
          </div>
        ))}
      </div>
    </section>
  );
}
