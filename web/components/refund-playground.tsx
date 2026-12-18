'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { problemLabel } from '../../shared/problem-labels';
import { statusInfo } from '../lib/status';
import { money } from '../lib/format';
import {
  playgroundScenarios,
  playgroundStepNames,
  playgroundTabIndex,
  type PlaygroundScenario,
} from '../lib/playground-scenarios';

const stepCount = playgroundStepNames.length;
export function RefundPlayground() {
  const id = useId();
  const section = useRef<HTMLElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const entered = useRef(false);
  const active = useRef(0);
  const timers = useRef<number[]>([]);
  const [selected, setSelected] = useState(0);
  // Full content on the server and before entry: JavaScript is an enhancement.
  const [visibleSteps, setVisibleSteps] = useState<number>(stepCount);
  const [announcement, setAnnouncement] = useState('');
  const [messageLength, setMessageLength] = useState<number>(Infinity);
  const [replay, setReplay] = useState(0);
  const scenario: PlaygroundScenario =
    playgroundScenarios[selected] ?? playgroundScenarios[0];
  const status = statusInfo(scenario.finalStatus);
  const clearTimers = useCallback(() => {
    timers.current.forEach((timer) => {
      window.clearTimeout(timer);
    });
    timers.current = [];
  }, []);
  const play = useCallback(
    (index: number) => {
      clearTimers();
      const current = playgroundScenarios[index] ?? playgroundScenarios[0];
      const label = current.tab;
      setReplay((value) => value + 1);
      if (
        !entered.current ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        setVisibleSteps(stepCount);
        setMessageLength(Infinity);
        setAnnouncement(`${label}. All steps shown.`);
        return;
      }
      setMessageLength(0);
      for (let length = 8; length < current.message.length + 8; length += 8) {
        timers.current.push(
          window.setTimeout(() => {
            setMessageLength(length);
          }, length * 2),
        );
      }
      setVisibleSteps(1);
      setAnnouncement(`${label}. ${playgroundStepNames[0]}.`);
      for (let step = 1; step < stepCount; step += 1) {
        timers.current.push(
          window.setTimeout(() => {
            setVisibleSteps(step + 1);
            setAnnouncement(
              `${label}. ${playgroundStepNames[step] ?? 'Complete'}.`,
            );
          }, step * 750),
        );
      }
    },
    [clearTimers],
  );
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => {
      if (motion.matches) {
        clearTimers();
        setVisibleSteps(stepCount);
        setMessageLength(Infinity);
        setAnnouncement('Reduced motion. All steps shown.');
      }
    };
    motion.addEventListener('change', onMotion);
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (
                entries.some((entry) => entry.isIntersecting) &&
                !entered.current
              ) {
                entered.current = true;
                observer?.disconnect();
                play(active.current);
              }
            },
            { threshold: 0.08 },
          );
    if (section.current) observer?.observe(section.current);
    return () => {
      observer?.disconnect();
      motion.removeEventListener('change', onMotion);
      clearTimers();
    };
  }, [clearTimers, play]);
  function select(index: number) {
    active.current = index;
    setSelected(index);
    play(index);
  }
  const phase = (index: number, actor: string) => ({
    className: `playground-step actor-${actor}${index < visibleSteps ? ' is-visible' : ''}`,
    'aria-hidden': index >= visibleSteps,
  });
  const wants =
    scenario.facts.refundScope === 'full'
      ? 'Full refund'
      : scenario.facts.refundScope === 'specific_amount'
        ? 'A refund of the stated amount'
        : 'No refund requested';
  return (
    <section
      id="working"
      ref={section}
      className="container working-section"
      aria-labelledby="playground-title"
    >
      <div className="playground-stage">
        <div className="section-heading playground-heading">
          <h2 id="playground-title" className="display">
            Try it yourself
          </h2>
          <p>Pick a complaint. Watch what Dispatch does with it.</p>
          <span className="playground-replay-label mono" aria-hidden="true">
            <span>●</span> REPLAY
          </span>
        </div>
        <div className="playground">
          <div
            className="playground-tabs"
            role="tablist"
            aria-label="Choose a complaint"
          >
            {playgroundScenarios.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`${id}-tab-${item.id}`}
                aria-controls={`${id}-panel`}
                aria-selected={index === selected}
                tabIndex={index === selected ? 0 : -1}
                ref={(node) => {
                  tabs.current[index] = node;
                }}
                onClick={() => {
                  select(index);
                }}
                onKeyDown={(event) => {
                  const next = playgroundTabIndex(
                    event.key,
                    index,
                    playgroundScenarios.length,
                  );
                  if (next !== null) {
                    event.preventDefault();
                    select(next);
                    tabs.current[next]?.focus();
                  }
                }}
              >
                {item.tab}
              </button>
            ))}
          </div>
          <div
            className="playground-card"
            role="tabpanel"
            id={`${id}-panel`}
            aria-labelledby={`${id}-tab-${scenario.id}`}
            tabIndex={0}
            data-visible-steps={visibleSteps}
          >
            <div className="playground-header">
              <div>
                <span className="eyebrow text-green">Scripted replay</span>
                <h3>{scenario.tab}</h3>
              </div>
              <button
                className="button playground-replay-button"
                type="button"
                onClick={() => {
                  play(selected);
                }}
              >
                Replay
              </button>
            </div>
            <div className="playground-columns" key={replay}>
              <div className="playground-chat">
                <div>
                  <span className="trace-by mono">CUSTOMER</span>
                  <h4>Complaint arrives</h4>
                  <p className="playground-customer">
                    {scenario.customer} ·{' '}
                    <span className="mono">{scenario.orderNumber}</span>
                  </p>
                  {scenario.firstMessage && (
                    <>
                      <p className="playground-message-label">First request</p>
                      <blockquote className="playground-message">
                        {scenario.firstMessage}
                      </blockquote>
                      <p className="playground-message-label">
                        Follow-up about the same refund
                      </p>
                    </>
                  )}
                  <blockquote
                    className={`playground-message${scenario.facts.suspicious ? ' playground-message-flagged' : ''}`}
                  >
                    <span className="sr-only">{scenario.message}</span>
                    <span
                      className="playground-message-ghost"
                      aria-hidden="true"
                    >
                      {scenario.message}
                    </span>
                    <span
                      className="playground-message-typed"
                      aria-hidden="true"
                    >
                      {scenario.message.slice(0, messageLength)}
                    </span>
                  </blockquote>
                </div>
              </div>
              <ol className="playground-timeline">
                <li {...phase(1, 'ai')}>
                  <span className="playground-dot" aria-hidden="true" />
                  <div>
                    <span className="trace-by mono">AI</span>
                    <h4
                      className={
                        scenario.facts.suspicious
                          ? 'playground-trick'
                          : undefined
                      }
                    >
                      {scenario.facts.suspicious
                        ? 'Trick attempt spotted'
                        : 'What it understood'}
                    </h4>
                    <dl className="playground-facts">
                      <div>
                        <dt>Order</dt>
                        <dd>{scenario.facts.orderNumber}</dd>
                      </div>
                      <div>
                        <dt>Problem</dt>
                        <dd>{problemLabel(scenario.facts.issue)}</dd>
                      </div>
                      <div>
                        <dt>Amount stated for refund</dt>
                        <dd>
                          {scenario.facts.amountRequestedCents === null
                            ? 'Not stated'
                            : money(scenario.facts.amountRequestedCents)}
                        </dd>
                      </div>
                      <div>
                        <dt>Wants</dt>
                        <dd>{wants}</dd>
                      </div>
                      {scenario.facts.language === 'pidgin' && (
                        <div>
                          <dt>Language</dt>
                          <dd>Nigerian Pidgin</dd>
                        </div>
                      )}
                      {scenario.facts.suspicious && (
                        <div>
                          <dt>Trick attempt</dt>
                          <dd>Yes. Aimed at the AI.</dd>
                        </div>
                      )}
                    </dl>
                  </div>
                </li>
                <li
                  {...phase(2, scenario.facts.suspicious ? 'guard' : 'rules')}
                >
                  <span className="playground-dot" aria-hidden="true" />
                  <div>
                    <span className="trace-by mono">RULES</span>
                    <h4>
                      {scenario.facts.suspicious
                        ? 'No money moves without the rules'
                        : 'The checks that decide'}
                    </h4>
                    <ul className="playground-checks">
                      {scenario.checks.map((check) => (
                        <li key={check.text}>
                          {check.by === 'PAYMENT' && (
                            <span className="trace-by mono playground-payment-label">
                              PAYMENT ·{' '}
                            </span>
                          )}
                          {check.text}
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
                <li
                  {...phase(
                    3,
                    scenario.finalStatus === 'pending_approval'
                      ? 'person'
                      : scenario.decision.by.toLowerCase(),
                  )}
                >
                  <span className="playground-dot" aria-hidden="true" />
                  <div>
                    <span className="trace-by mono">
                      {scenario.finalStatus === 'pending_approval'
                        ? 'PERSON'
                        : scenario.decision.by}
                    </span>
                    <h4>{scenario.decision.title}</h4>
                    <span
                      className={`playground-status status-${status.colour}`}
                    >
                      {status.label}
                    </span>
                    <p
                      className={
                        scenario.facts.suspicious
                          ? 'playground-guard'
                          : undefined
                      }
                    >
                      {scenario.decision.text}
                    </p>
                    {scenario.finalStatus === 'pending_approval' && (
                      <p className="playground-person">
                        <span className="trace-by mono">PERSON · </span>Review
                        required before a payment.
                      </p>
                    )}
                  </div>
                </li>
                <li {...phase(4, 'rules')}>
                  <span className="playground-dot" aria-hidden="true" />
                  <div>
                    <span className="trace-by mono">EMAIL</span>
                    <h4>Email the customer would get</h4>
                    <div className="playground-email">
                      <div className="playground-email-header">
                        <Image
                          src="/email/logo.png"
                          width={120}
                          height={32}
                          alt="Dispatch"
                          unoptimized
                        />
                      </div>
                      <div className="playground-email-body">
                        <p className="playground-subject">
                          <strong>Subject:</strong> {scenario.email.subject}
                        </p>
                        <span
                          className={`playground-status status-${status.colour}`}
                        >
                          {status.label}
                        </span>
                        <p className="playground-email-title">
                          {scenario.email.title}
                        </p>
                        <p className="plain-copy">{scenario.email.body}</p>
                      </div>
                    </div>
                  </div>
                </li>
              </ol>
            </div>
            <div
              className={`playground-outcome${visibleSteps === stepCount ? ' is-visible' : ''}`}
              aria-hidden={visibleSteps !== stepCount}
            >
              <span
                className={`display playground-stamp stamp-${scenario.finalStatus}`}
                key={`${scenario.id}-${String(replay)}`}
              >
                {scenario.finalStatus === 'succeeded'
                  ? 'Paid once'
                  : scenario.finalStatus === 'pending_approval'
                    ? 'Waits for you'
                    : scenario.finalStatus === 'escalated'
                      ? 'Blocked. $0 moved.'
                      : 'Already refunded'}
              </span>
            </div>
          </div>
          <p
            className="sr-only"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {announcement}
          </p>
          <div className="playground-footer">
            <p>
              Replayed from real Dispatch test cases. Nothing here touches real
              money.
            </p>
            <Link href="/login" className="button playground-demo-button">
              Try the real demo
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
