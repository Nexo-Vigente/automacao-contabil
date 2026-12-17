'use client';

import SiegJobWatcher from '../components/Fiscal/SiegJobWatcher';
import ToastHost from '../components/Toast/Toast';
import Header from '../components/Header/Header';
import MarketTicker from '../components/MarketTicker/MarketTicker';
import Sidebar from '../components/Sidebar/Sidebar';
import PlatformStatusbar from './PlatformStatusbar/PlatformStatusbar';
import { ShellProvider } from './Shell/ShellContext';

/**
 * Casca: a faixa do Banco Central ocupa o topo inteiro.
 * Abaixo, a sidebar e a área de trabalho.
 */
export default function ClientLayout({ children }) {
  return (
    <ShellProvider>
      <div className="app-shell">
        <MarketTicker />
        <Sidebar />
        <div className="app-workspace">
          <Header />
          <div className="app-body">
            <main className="app-main" role="main">
              {children}
            </main>
          </div>
          <PlatformStatusbar />
        </div>
      </div>
      <ToastHost />
      <SiegJobWatcher />
    </ShellProvider>
  );
}
