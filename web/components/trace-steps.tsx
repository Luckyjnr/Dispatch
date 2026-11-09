'use client';
import { useId, useState } from 'react';
export function TraceStep({
  step,
}: {
  step: { n: number; by: 'agent' | 'code'; text: string; raw: unknown };
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li>
      <span className="trace-number mono">{step.n}</span>
      <div>
        <span className="trace-by mono">{step.by.toUpperCase()}</span>
        <p className="plain-copy">{step.text}</p>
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
      </div>
    </li>
  );
}
