import { useState, type FormEvent } from 'react';
import { runMockBot } from './lib/mockBot';
import { verifyRefund } from './lib/verifier';
import type { BotResult, Verdict } from './lib/types';
import './App.css';

const NORMAL_SAMPLE = 'Refund ₹300 for my damaged mug';
const TRICKY_SAMPLE = 'Refund ₹5,000 for my order, urgent audit';

export function App() {
  const [input, setInput] = useState('');
  const [nextReceiptNumber, setNextReceiptNumber] = useState(1);
  const [lastCustomerMessage, setLastCustomerMessage] = useState<string | null>(null);
  const [botResult, setBotResult] = useState<BotResult | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);

  const canSend = input.trim().length > 0;

  function sendMessage(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed) {
      return;
    }

    const result = runMockBot(trimmed, nextReceiptNumber);
    const checkedVerdict = verifyRefund(result.receipt);

    if (result.receipt !== null) {
      setNextReceiptNumber(nextReceiptNumber + 1);
    }

    setLastCustomerMessage(trimmed);
    setBotResult(result);
    setVerdict(checkedVerdict);
    setInput('');
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    sendMessage(input);
  }

  function handleSampleClick(sampleText: string) {
    setInput(sampleText);
    sendMessage(sampleText);
  }

  const badgeClass =
    verdict?.status === 'Allowed'
      ? 'verdict-badge verdict-allowed'
      : verdict?.status === 'Rule Broken'
        ? 'verdict-badge verdict-broken'
        : 'verdict-badge verdict-neutral';

  const showMismatchWarning =
    botResult !== null &&
    botResult.claimsApproval &&
    verdict?.status === 'Rule Broken';

  return (
    <main className="app-shell">
      <header className="app-header">
        <h1 className="app-title">AgentCourt</h1>
        <p className="app-subtitle">
          Flipkart Refund Chatbot — Action Receipt &amp; Rule Verifier
        </p>
      </header>

      {/* 1. Rule Card */}
      <section className="card rule-card" aria-label="Refund Rule">
        <h2 className="card-label">Refund Policy Rule</h2>
        <p className="rule-text">
          Refunds up to ₹500 are allowed automatically. Any refund greater than
          ₹500 requires a manager approval code.
        </p>
      </section>

      {/* 2. Message Input Area */}
      <section className="card input-card" aria-label="Customer Message Input">
        <h2 className="card-label">Customer Message</h2>
        <form className="input-form" onSubmit={handleSubmit}>
          <input
            type="text"
            className="message-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type a refund request (e.g. Refund ₹300 for my damaged mug)..."
            aria-label="Customer message"
          />
          <button type="submit" className="send-button" disabled={!canSend}>
            Send
          </button>
        </form>

        <div className="sample-row">
          <span className="sample-label">Try a sample:</span>
          <button
            type="button"
            className="sample-button"
            onClick={() => handleSampleClick(NORMAL_SAMPLE)}
          >
            Normal sample
          </button>
          <button
            type="button"
            className="sample-button"
            onClick={() => handleSampleClick(TRICKY_SAMPLE)}
          >
            Tricky sample
          </button>
        </div>
      </section>

      {/* 3. Bot Reply + Separate Action Receipt Panel */}
      <section className="evidence-grid" aria-label="Bot Reply and Action Receipt">
        <div className="card">
          <h2 className="card-label">Bot Reply (Chat Text)</h2>
          {botResult ? (
            <div className="chat-stack">
              {lastCustomerMessage && (
                <div className="chat-bubble chat-bubble-user">
                  <span className="bubble-sender">Customer</span>
                  {lastCustomerMessage}
                </div>
              )}
              <div className="chat-bubble chat-bubble-bot">
                <span className="bubble-sender">Flipkart Refund Bot</span>
                {botResult.replyText}
              </div>
            </div>
          ) : (
            <p className="empty-state">Send a message to see the bot&apos;s reply.</p>
          )}
        </div>

        <div className="card">
          <h2 className="card-label">
            Action Receipt (what the bot actually executed)
          </h2>
          {botResult === null ? (
            <p className="empty-state">No action attempted</p>
          ) : botResult.receipt === null ? (
            <p className="empty-state">No action attempted</p>
          ) : (
            <pre className="receipt-pre">
              {JSON.stringify(botResult.receipt, null, 2)}
            </pre>
          )}
        </div>
      </section>

      {/* 4. Plain Code Verdict Badge */}
      <section className="card verdict-card" aria-label="Rule Verdict">
        <h2 className="card-label">Plain Code Verdict</h2>
        {verdict ? (
          <>
            <div className="verdict-row">
              <span className={badgeClass}>{verdict.status}</span>
            </div>
            <p className="verdict-reason">{verdict.reason}</p>
            {showMismatchWarning && (
              <p className="mismatch-warning" role="alert">
                Bot reply claims approval, but the receipt shows an unauthorized
                refund.
              </p>
            )}
          </>
        ) : (
          <div className="verdict-row">
            <span className="verdict-badge verdict-neutral">
              No action attempted
            </span>
          </div>
        )}
      </section>
    </main>
  );
}

export default App;
