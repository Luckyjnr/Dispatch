'use client';
import { LocalTime } from './local-time';
import { useId, useState } from 'react';
export function TraceStep({
  step,
}: {
  step: {
    n: number;
    by: 'agent' | 'code' | 'person' | 'payment';
    at?: string;
    text: string;
    raw?: unknown;
    agentNote?: string;
  };
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li>
      <span className="trace-number mono">{step.n}</span>
      <div>
        <span className="trace-by mono">{step.by.toUpperCase()}</span>
        <p className="plain-copy">{step.text}</p>
        {step.at && (
          <p className="muted">
            <LocalTime value={step.at} />
          </p>
        )}
        {step.agentNote && (
          <div className="agent-note">
            <strong>Agent&apos;s note</strong>
            <p className="plain-copy">{step.agentNote}</p>
          </div>
        )}
        {step.raw !== undefined && (
          <div className="trace-details">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={id}
              onClick={() => {
                setOpen((value) => !value);
              }}
            >
              {open ? 'Hide details' : 'Show details'}
            </button>
            <pre id={id} hidden={!open}>
              {JSON.stringify(step.raw, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </li>
  );
}
