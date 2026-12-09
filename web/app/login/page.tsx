import { safeSignInReturn } from '../../../shared/sign-in-return';
import { redirect } from 'next/navigation';
import { Brand } from '../../components/brand';
import { LoginForm } from '../../components/login-form';
import { currentUser } from '../../lib/api';
import { stats } from '../../content/stats';

export const metadata = { title: 'Sign in' };
export const dynamic = 'force-dynamic';
const feed = [
  'Reads the complaint',
  'Finds the customer’s own order',
  'Checks the remaining balance',
  'Keeps large refunds for your team',
  'Records every decision',
];
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const next = safeSignInReturn((await searchParams).next);
  if (await currentUser()) redirect(next);
  return (
    <div className="login-page">
      <aside className="login-story">
        <Brand dark />
        <div className="login-story-main">
          <h1 className="display up">
            While you were away,
            <br />
            <span className="text-lime">it kept count.</span>
          </h1>
          <div className="login-feed">
            <div className="console-header">
              <span>The refunds workflow</span>
              <span className="text-lime">Paid once</span>
            </div>
            {feed.map((line, index) => (
              <div
                className="feed"
                key={line}
                style={{ animationDelay: `${String(0.6 + index * 0.5)}s` }}
              >
                <span className="dot text-lime" />
                <span>{line}</span>
              </div>
            ))}
          </div>
        </div>
        <p className="login-story-foot">
          {stats.unsafeDecisions} unsafe decisions in the reported test.
        </p>
      </aside>
      <main id="main" className="login-main">
        <LoginForm next={next} />
      </main>
    </div>
  );
}
