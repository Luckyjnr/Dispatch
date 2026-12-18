import { Sidebar } from '../../../components/sidebar';
export default function Loading() {
  return (
    <div className="dashboard-shell">
      <Sidebar active="runs" />
      <main
        id="main"
        className="dashboard-main"
        aria-busy="true"
        aria-label="Loading agent run"
      >
        <span className="sr-only">Loading agent run…</span>
        <div className="skeleton skeleton-heading" />
        <div className="panel skeleton skeleton-panel" />
      </main>
    </div>
  );
}
