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

export default function LandingPage() {
  return (
    <div className="landing">
      <header className="site-header container">
        <Brand />
        <nav aria-label="Main navigation">
          <a href="#how">How it works</a>
          <a href="#safety">Safety</a>
          <a href="#features">Features</a>
          <a href="#pricing">Pricing</a>
        </nav>
        <div className="header-actions">
          <Link href="/login" className="button outline">
            Sign in
          </Link>
          <Link href="/login" className="button dark">
            Get started <Icon name="arrow" size={14} />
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
            <h1 id="hero-title" className="display">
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
          <div className="workflow-labels up delay-4" aria-label="Workflow">
            {['Read', 'Check', 'Approve', 'Pay once'].map((word) => (
              <span key={word}>{word}</span>
            ))}
          </div>
          <div className="hero-stage">
            <div className="hero-word word" aria-hidden="true">
              REFUNDS
            </div>
            <div className="preview-wrap rise">
              <div
                className="product-preview float"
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
          <div className="marquee">
            {[0, 1].map((copy) => (
              <div key={copy} aria-hidden={copy === 1}>
                <span>Built with</span>
                <strong>Stripe</strong>
                <strong>Postgres</strong>
                <strong>OpenAI-compatible models</strong>
                <strong>Human approval</strong>
              </div>
            ))}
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
              {Array.from({ length: stats.raceRequests }, (_, index) => (
                <div
                  className="race-row row"
                  key={index}
                  style={{ animationDelay: `${String(index * 0.25)}s` }}
                >
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  <span className={index === 0 ? 'text-lime' : ''}>
                    {index === 0
                      ? 'OK       approved'
                      : 'REFUSED  already refunded'}
                  </span>
                </div>
              ))}
              <div className="console-footer">
                {stats.raceRefunds} refund. Paid once through Stripe.
              </div>
            </div>
            <div className="safety-stats">
              <div>
                <strong className="text-lime">{stats.unsafeDecisions}</strong>
                <span>unsafe decisions in the reported test</span>
              </div>
              <div>
                <strong>
                  {stats.hiddenCorrect}/{stats.hiddenTotal}
                </strong>
                <span>right on complaints it had never seen</span>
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
          id="pricing"
          className="container cta-section"
          aria-labelledby="cta-title"
        >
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
