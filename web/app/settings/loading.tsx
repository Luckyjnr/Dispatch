import { Sidebar } from '../../components/sidebar';
export default function Loading() {
  return (
    <div className="dashboard-shell">
      <Sidebar active="settings" />
      <main
        id="main"
        className="dashboard-main"
        aria-busy="true"
        aria-label="Loading settings"
      >
        <div className="skeleton skeleton-heading" />
        <div className="panel skeleton inbox-skeleton" />
      </main>
    </div>
  );
}
