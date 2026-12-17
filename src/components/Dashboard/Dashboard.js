'use client';

import DashboardEntregas from './DashboardEntregas';
import './Dashboard.css';

/** Agenda de obrigações — lista do mês. */
export default function Dashboard() {
  return (
    <div className="dashboard dashboard--wide">
      <DashboardEntregas />
    </div>
  );
}
