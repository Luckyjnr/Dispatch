import { Sidebar } from '../../components/sidebar';

export default function Loading() {
  return (
    <div className="dashboard-shell">
      <Sidebar />
      <main
        id="main"
        className="dashboard-main"
        aria-busy="true"
        aria-label="Loading dashboard"
      >
        <span className="sr-only">Loading your dashboard…</span>
        <div className="skeleton skeleton-heading" />
        <div className="metrics-grid">
          {[0, 1, 2, 3].map((key) => (
            <div className="metric skeleton" key={key} />
          ))}
        </div>
        <div className="dashboard-columns">
          <div className="panel skeleton skeleton-panel" />
          <div className="panel skeleton skeleton-panel" />
        </div>
      </main>
    </div>
  );
}
