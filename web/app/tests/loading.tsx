import { Sidebar } from '../../components/sidebar';
export default function Loading() {
  return (
    <div className="dashboard-shell">
      <Sidebar active="tests" />
      <main
        id="main"
        className="dashboard-main"
        aria-busy="true"
        aria-label="Loading tests"
      >
        <span className="sr-only">Loading tests…</span>
        <div className="skeleton skeleton-heading" />
        <div className="panel skeleton skeleton-panel" />
      </main>
    </div>
  );
}
