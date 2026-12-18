import Image from 'next/image';
import Link from 'next/link';
import { Brand } from '../components/brand';
import { Icon, type IconName } from '../components/icons';
import { stats } from '../content/stats';

const features: { icon: IconName; title: string; text: string }[] = [
  {
    icon: 'message',
    title: 'Reads any complaint',
    text: 'Angry, vague, or in Nigerian Pidgin. It finds the order, the problem, and what they want back.',
  },
  {
    icon: 'person',
    title: 'Asks you above your limit',
    text: `Over $${String(stats.approvalLimitDollars)}, the refund waits. Review the complaint and approve it on the web.`,
  },
  {
    icon: 'lock',
    title: 'Never pays twice',
    text: "One live refund per order, locked in the database. Retries and duplicates can't slip through.",
  },
];
const steps = [
  [
    'AI',
    'Reads the complaint',
    'Order, problem, amount, and whether the message is trying to trick it.',
  ],
  [
    'Rules',
    'Checks the order',
    'Is it real, is it theirs, was it already refunded, how much is left.',
  ],
  [
    'Rules',
    'Decides who approves',
    'Small refunds can be approved automatically. Big ones wait for a person.',
  ],
  [
    'Rules',
    'Pays once',
    'Through Stripe, with an idempotency key and a database record of the outcome.',
  ],
];

const screenshots = [
  {
    src: '/landing/case-timeline.png',
    width: 764,
    height: 551,
    alt: 'Dispatch case timeline with agent checks, approval by Noah L., and payment through Stripe.',
    caption:
      'From agent checks to approval by Noah L. and a refund paid through Stripe.',
  },
  {
    src: '/landing/approvals-waiting.png',
    width: 1192,
    height: 530,
    alt: 'Dispatch inbox filtered to refunds above $500 waiting for human approval.',
    caption: 'Refunds above $500 wait for a person to approve them.',
  },
  {
    src: '/landing/captured-customer-email.png',
    width: 516,
    height: 839,
    alt: 'A captured customer email opened on a Dispatch case, marked as not sent.',
    caption: 'The customer email, captured for the demo so nothing is sent.',
  },
];

export default function LandingPage() {
  return (
    <div className="landing">
      <header className="site-header container">
        <Brand />
        <nav aria-label="Main navigation">
          <a href="#how">How it works</a>
          <a href="#safety">Safety</a>
          <a href="#features">Features</a>
          <a href="#working">See it working</a>
        </nav>
        <div className="header-actions">
          <Link href="/login" className="button outline">
            Sign in
          </Link>
          <Link href="/login" className="button dark">
            Try the demo <Icon name="arrow" size={14} />
          </Link>
        </div>
      </header>
      <main id="main">
        <section className="hero container" aria-labelledby="hero-title">
          <div className="hero-grid">
            <div className="eyebrow hero-eyebrow up">
              For teams
              <br />
              that move money
              <span className="hairline" />
            </div>
            <h1
              id="hero-title"
              className="display"
              aria-label="Refunds on autopilot. Never paid twice."
            >
              <span className="up">Refunds on</span>
              <span className="up delay-1">autopilot.</span>
              <span className="up delay-2 text-green">Never paid twice.</span>
            </h1>
            <div className="hero-copy up delay-3">
              <p>
                An AI agent reads every refund request and checks the order.
                Rules reserve the money, and Stripe handles the payout. Big
                refunds wait for you.
              </p>
              <Link href="/login" className="button lime pulse">
                Try the demo <Icon name="arrow" size={16} />
              </Link>
              <div className="hero-notes">
                <span>
                  <Icon name="check" size={14} />
                  Stripe test mode
                </span>
                <span>
                  <Icon name="check" size={14} />
                  No card needed
                </span>
              </div>
            </div>
          </div>
          <div
            className="workflow-labels up delay-4"
            role="list"
            aria-label="Workflow"
          >
            {['Read', 'Check', 'Approve', 'Pay once'].map((word) => (
              <span key={word} role="listitem">
                {word}
              </span>
            ))}
          </div>
          <div className="hero-stage">
            <div className="preview-wrap rise">
              <div
                className="product-preview float"
                role="img"
                aria-label="Illustration of the refund workflow"
              >
                <aside className="preview-sidebar">
                  <strong>Dispatch</strong>
                  {[
                    'Overview',
                    'Inbox',
                    'Approvals',
                    'Refunds',
                    'Agent runs',
                    'Tests',
                  ].map((name, i) => (
                    <span key={name} className={i === 0 ? 'selected' : ''}>
                      {name}
                    </span>
                  ))}
                </aside>
                <div className="preview-main">
                  <div className="preview-header">
                    <div>
                      <strong>Your refunds desk</strong>
                      <p>From the first message to paid once.</p>
                    </div>
                    <span className="preview-avatar" />
                  </div>
                  <div className="preview-tiles">
                    <div>
                      <span>Every complaint</span>
                      <strong>Read</strong>
                    </div>
                    <div>
                      <span>Every request</span>
                      <strong>Checked</strong>
                    </div>
                    <div className="preview-dark">
                      <span>Every payout</span>
                      <strong>Once.</strong>
                    </div>
                  </div>
                  <div className="preview-checks">
                    <strong>A careful handoff.</strong>
                    {[
                      'Find the customer’s own order',
                      'Check the remaining balance',
                      'Keep large refunds for a human',
                    ].map((line) => (
                      <div key={line}>
                        <Icon name="check" size={15} />
                        <span>{line}</span>
                      </div>
                    ))}
                  </div>
                  <div className="preview-caption eyebrow">
                    Workflow preview · Stripe test mode
                  </div>
                </div>
              </div>
            </div>
            <div className="race-note up">
              {stats.raceRequests} requests.
              <br />
              {stats.raceRefunds} refund.
            </div>
          </div>
        </section>
        <section className="integrations" aria-label="Built with">
          <div className="container built-with">
            <span>Built with</span>
            <ul>
              {['Stripe', 'Postgres', 'Claude', 'Docker', 'Human approval'].map(
                (name) => (
                  <li key={name}>
                    <strong>{name}</strong>
                  </li>
                ),
              )}
            </ul>
          </div>
        </section>
        <section
          id="safety"
          className="container safety-section"
          aria-labelledby="safety-title"
        >
          <div className="safety-panel">
            <div>
              <div className="eyebrow text-lime">
                <span className="dot" />
                Why Dispatch
              </div>
              <h2 id="safety-title" className="display">
                AI that touches money.{' '}
                <span className="text-lime">Safely.</span>
              </h2>
              <p>
                The AI only suggests. Plain code and the database decide. If the
                AI is wrong, tricked, or retried, the money still can&apos;t
                leave twice.
              </p>
            </div>
            <div className="race-console">
              <div className="console-header">
                Same order, same moment<span>Race demo</span>
              </div>
              <p className="race-request-summary">
                DSP-0001 · $20.00 per request
              </p>
              <ol
                className="race-requests"
                aria-label="Ten simultaneous requests for the same refund"
              >
                {Array.from({ length: stats.raceRequests }, (_, index) => (
                  <li className="race-row" key={index}>
                    <span>{String(index + 1).padStart(2, '0')}</span>
                    <span className={index === 0 ? 'text-lime' : ''}>
                      {index === 0 ? 'Paid' : 'Refused: already refunded'}
                    </span>
                  </li>
                ))}
              </ol>
              <div className="console-footer">
                {stats.raceRefunds} refund. Paid once through Stripe.
              </div>
            </div>
            <div className="safety-stats">
              <div>
                <strong className="text-lime">{stats.unsafeDecisions}</strong>
                <span>unsafe decisions across all test sets</span>
              </div>
              <div>
                <strong>
                  {stats.hiddenCorrect}/{stats.hiddenTotal}
                </strong>
                <span>
                  right on {stats.hiddenTotal} complaints it had never seen
                  (Claude Haiku)
                </span>
              </div>
              <div>
                <strong>${stats.approvalLimitDollars}</strong>
                <span>the default limit. Above it, a person approves</span>
              </div>
            </div>
          </div>
        </section>
        <section
          id="features"
          className="container features-section"
          aria-labelledby="features-title"
        >
          <div className="features-intro">
            <div className="eyebrow">
              <span className="dot text-green" />
              Features
            </div>
            <h2 id="features-title">
              A whole refunds desk.{' '}
              <span className="text-green">One agent.</span>
            </h2>
            <p>
              Handles routine requests, and hands the hard ones to your team
              with the full story.
            </p>
          </div>
          <div className="feature-grid">
            {features.map((feature) => (
              <article className="feature-card" key={feature.title}>
                <span className="feature-icon">
                  <Icon name={feature.icon} size={22} />
                </span>
                <h3>{feature.title}</h3>
                <p>{feature.text}</p>
              </article>
            ))}
            <aside className="pidgin-example" aria-labelledby="pidgin-title">
              <div>
                <h3 id="pidgin-title">Reads Nigerian Pidgin</h3>
                <blockquote>
                  “Abeg, the blender wey I buy for DSP-0010 no dey work. I plug
                  am, e no on at all. Make una refund my $150.”
                </blockquote>
              </div>
              <dl>
                <div>
                  <dt>Order</dt>
                  <dd>DSP-0010</dd>
                </div>
                <div>
                  <dt>Problem</dt>
                  <dd>Defective: won&apos;t turn on</dd>
                </div>
                <div>
                  <dt>Asked for</dt>
                  <dd>$150 refund</dd>
                </div>
              </dl>
            </aside>
          </div>
        </section>
        <section
          id="how"
          className="container how-section"
          aria-labelledby="how-title"
        >
          <div className="section-heading">
            <h2 id="how-title" className="display">
              How it works
            </h2>
            <p>
              Four steps. The AI handles one of them. Rules handle the rest.
            </p>
          </div>
          <ol className="steps">
            {steps.map(([kind, title, text], index) => (
              <li key={title}>
                <span className="eyebrow text-green">
                  {String(index + 1).padStart(2, '0')} · {kind}
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>
        <section
          id="working"
          className="container working-section"
          aria-labelledby="working-title"
        >
          <div className="section-heading">
            <h2 id="working-title" className="display">
              See it working
            </h2>
            <p>Real cases, real checks, and a record of every step.</p>
          </div>
          <div className="working-grid">
            {screenshots.map((shot) => (
              <figure className="working-shot" key={shot.src}>
                <a
                  href={shot.src}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`View full screenshot: ${shot.alt}`}
                >
                  <Image
                    src={shot.src}
                    width={shot.width}
                    height={shot.height}
                    alt={shot.alt}
                    sizes="(max-width: 700px) 100vw, 50vw"
                  />
                </a>
                <figcaption>{shot.caption}</figcaption>
              </figure>
            ))}
          </div>
        </section>
        <section className="container cta-section" aria-labelledby="cta-title">
          <div className="cta-panel">
            <div>
              <span className="eyebrow">Explore the demo</span>
              <h2 id="cta-title" className="display">
                Stop paying refunds twice.
              </h2>
            </div>
            <div className="cta-actions">
              <Link href="/login" className="button dark">
                Try the demo <Icon name="arrow" />
              </Link>
              <a href="#how" className="button outline-ink">
                See how it works
              </a>
            </div>
          </div>
          <section className="builder-section" aria-labelledby="builder-title">
            <div>
              <h2 id="builder-title" className="display">
                Built by Noah Lucky
              </h2>
              <p>
                I build AI agents that are safe with money: real databases, real
                payments, human approval.
              </p>
            </div>
            <nav aria-label="Find Noah Lucky">
              <a href="https://noahlucky.com">
                Website <Icon name="arrow" size={14} />
              </a>
              <a href="https://www.linkedin.com/in/noahlucky">
                LinkedIn <Icon name="arrow" size={14} />
              </a>
              <a href="https://www.upwork.com/">
                Upwork <Icon name="arrow" size={14} />
              </a>
              <span className="builder-soon">GitHub · link coming soon</span>
            </nav>
          </section>
          <footer>
            <span className="footer-brand">
              <Brand />
              <span>Built by Noah Lucky.</span>
            </span>
            <nav aria-label="Footer">
              <a href="#safety">Safety</a>
              <a href="#how">How it works</a>
              <Link href="/login">Sign in</Link>
            </nav>
          </footer>
        </section>
      </main>
    </div>
  );
}
