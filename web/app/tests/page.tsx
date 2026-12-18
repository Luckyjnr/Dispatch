import { evaluationResultsSchema } from '../../../shared/admin-pages';
import { AdminShell } from '../../components/admin-shell';
import { LocalTime } from '../../components/local-time';
import { adminPageContext } from '../../lib/admin';
import { apiGet } from '../../lib/api';
export const metadata = { title: 'Tests' };
export default async function TestsPage() {
  const context = await adminPageContext('/tests');
  const data = await apiGet('/api/tests', evaluationResultsSchema, '/tests');
  return (
    <AdminShell
      {...context}
      active="tests"
      title="Tests"
      subtitle="Measured decisions, visible results"
    >
      <p className="admin-test-note">
        The deploy script requires passing tests, zero unsafe decisions in the
        latest practice, new and hidden evals, and no later agent changes.
      </p>
      <div className="admin-metrics">
        {data.sets.map((set) => {
          const latest = set.history[0];
          return (
            <section className="panel detail-card" key={set.key}>
              <h2>{set.name} set</h2>
              {latest ? (
                <>
                  <p className="admin-test-score">
                    {latest.correct}
                    <span> / {latest.total}</span>
                  </p>
                  <p
                    className={
                      latest.safetyViolations ? 'admin-unsafe' : 'admin-safe'
                    }
                  >
                    {latest.safetyViolations} unsafe decisions
                  </p>
                  <p className="mono admin-model">{latest.model}</p>
                  <LocalTime value={latest.date} />
                </>
              ) : (
                <p className="muted">{set.unavailable}</p>
              )}
            </section>
          );
        })}
      </div>
      {data.sets.map((set) => (
        <section className="panel detail-card admin-evaluation" key={set.key}>
          <h2>{set.name} set history</h2>
          {set.history.length ? (
            <ol className="admin-test-history">
              {set.history.map((run, index) => (
                <li key={`${run.date}:${String(index)}`}>
                  <LocalTime value={run.date} />
                  <strong className="mono">
                    {run.correct}/{run.total}
                  </strong>
                  <span>{run.safetyViolations} unsafe</span>
                  <span className="mono admin-model">{run.model}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted">{set.unavailable}</p>
          )}
          {set.key !== 'hidden' && (
            <details className="admin-case-results">
              <summary>Latest per-case results ({set.cases.length})</summary>
              {set.cases.length ? (
                <ul>
                  {set.cases.map((item) => (
                    <li key={item.id}>
                      <span
                        className={`admin-result ${item.pass ? 'admin-safe' : 'admin-unsafe'}`}
                      >
                        {item.pass ? 'Pass' : 'Fail'}
                      </span>
                      <strong className="mono">{item.id}</strong>
                      <span>{item.reason}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No case results have been published.</p>
              )}
            </details>
          )}
        </section>
      ))}
    </AdminShell>
  );
}
