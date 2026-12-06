import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  FileCode2,
  FlaskConical,
  GitCompare,
  History,
  LayoutDashboard,
  Lock,
  Menu,
  PlusSquare,
  Search,
  Server,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { BenchmarkCase, ProviderId } from './shared/types';
import { apiRequest, type AuthState, type PageId } from './lib/api';
import { AuthModal } from './components/AuthModal';
import { ImportReviewModal } from './components/ImportReviewModal';
import { DashboardView } from './views/DashboardView';
import {
  CreateExperimentView,
  ExperimentsView,
  type ExperimentSummaryRow,
} from './views/ExperimentsView';
import { CasesView } from './views/CasesView';
import { ProvidersView, ReviewResultsView } from './views/ProvidersAndResultsView';
import { EvidenceVerificationView, FindingExplorerView } from './views/FindingsAndEvidenceView';
import { StatisticsView } from './views/StatisticsView';
import { ProoflineView } from './views/ProoflineView';
import { RunHistoryView, SettingsView } from './views/RunHistoryAndSettingsView';

interface NavItem {
  id: PageId;
  label: string;
  section: 'Benchmarks' | 'Evaluation' | 'Operations';
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Overview', section: 'Benchmarks', icon: LayoutDashboard },
  { id: 'experiments', label: 'Experiments', section: 'Benchmarks', icon: FlaskConical },
  { id: 'create_experiment', label: 'Create Experiment', section: 'Benchmarks', icon: PlusSquare },
  { id: 'cases', label: 'Benchmark Cases', section: 'Benchmarks', icon: FileCode2 },
  { id: 'providers', label: 'Providers', section: 'Evaluation', icon: Server },
  { id: 'results', label: 'Review Results', section: 'Evaluation', icon: GitCompare },
  { id: 'findings', label: 'Finding Explorer', section: 'Evaluation', icon: Search },
  { id: 'evidence', label: 'Evidence & Adjudication', section: 'Evaluation', icon: CheckCircle2 },
  { id: 'statistics', label: 'Statistical Analysis', section: 'Evaluation', icon: BarChart3 },
  { id: 'proofline', label: 'Proofline Integration', section: 'Operations', icon: ShieldCheck },
  { id: 'runs', label: 'Run History', section: 'Operations', icon: History },
  { id: 'settings', label: 'Settings & Docs', section: 'Operations', icon: Settings },
];

const TOP_NAV_LINKS: Array<{ id: PageId; label: string }> = [
  { id: 'dashboard', label: 'Method' },
  { id: 'experiments', label: 'Pipeline' },
  { id: 'statistics', label: 'Metrics' },
  { id: 'proofline', label: 'Proofline' },
];

export default function App() {
  const [page, setPage] = useState<PageId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const [auth, setAuth] = useState<AuthState>({
    authenticated: false,
    actor: null,
    configured: false,
    mode: 'unclaimed_first_run',
    api_token_configured: false,
    token: null,
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [experiments, setExperiments] = useState<ExperimentSummaryRow[]>([]);
  const [cases, setCases] = useState<BenchmarkCase[]>([]);
  const [selectedExperimentId, setSelectedExperimentId] = useState<string>('');
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importProvider, setImportProvider] = useState<ProviderId>('proofline');

  const triggerRefresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  useEffect(() => {
    apiRequest<Omit<AuthState, 'token'>>('/api/auth/status', { token: auth.token })
      .then((res) =>
        setAuth((prev) => ({
          ...prev,
          ...res,
        }))
      )
      .catch(() => {});
  }, [auth.token, refreshKey]);

  useEffect(() => {
    Promise.all([
      apiRequest<{ experiments: ExperimentSummaryRow[] }>('/api/experiments'),
      apiRequest<{ cases: BenchmarkCase[] }>('/api/cases'),
    ])
      .then(([expRes, caseRes]) => {
        setExperiments(expRes.experiments);
        setCases(caseRes.cases);
        setSelectedExperimentId((prev) => prev || expRes.experiments[0]?.experiment_id || 'all');
      })
      .catch(() => {});
  }, [refreshKey]);

  const currentNav = NAV_ITEMS.find((n) => n.id === page) ?? NAV_ITEMS[0];

  function handleNavigate(next: PageId) {
    setPage(next);
    setMobileMenuOpen(false);
  }

  function handleOpenImport(provider: ProviderId = 'proofline') {
    setImportProvider(provider);
    setImportModalOpen(true);
  }

  function handleInspectEvidence(findingId: string) {
    setSelectedFindingId(findingId);
    setPage('evidence');
  }

  const sections: Array<'Benchmarks' | 'Evaluation' | 'Operations'> = [
    'Benchmarks',
    'Evaluation',
    'Operations',
  ];

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#080808]">
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#202020] shrink-0 lg:hidden">
        <button
          type="button"
          onClick={() => handleNavigate('dashboard')}
          className="font-display text-2xl tracking-wide leading-none whitespace-nowrap shrink-0"
        >
          <span className="text-white">REVIEW</span>
          <span className="text-[#D4FF00]">PROOF</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="p-1.5 text-[#A3A3A3] hover:text-white"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-6 space-y-7" aria-label="Workbench navigation">
        {sections.map((section, idx) => (
          <div key={section}>
            <div className="px-3 mb-2 font-mono text-[10px] tracking-[0.14em] uppercase text-[#666666]">
              0{idx + 1} / {section}
            </div>
            <div className="space-y-0.5">
              {NAV_ITEMS.filter((item) => item.section === section).map((item) => {
                const Icon = item.icon;
                const active = page === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-[12px] font-mono tracking-wide transition-colors duration-150 whitespace-nowrap ${
                      active
                        ? 'bg-[#D4FF00] text-[#050505] font-semibold'
                        : 'text-[#A3A3A3] hover:bg-[#141414] hover:text-white'
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? 'text-[#050505]' : 'text-[#666666]'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-[#202020] space-y-2.5">
        <button
          type="button"
          onClick={() => setAuthModalOpen(true)}
          className="w-full inline-flex items-center justify-center gap-2 btn-secondary px-3 py-2 text-[11px] whitespace-nowrap"
        >
          <Lock className="w-3 h-3" />
          <span className="truncate">{auth.authenticated ? auth.actor : 'Sign In'}</span>
        </button>
        <div className="font-mono text-[10px] text-[#666666] flex items-center justify-between tabular-nums">
          <span>{cases.length} CASES</span>
          <span>{experiments.length} EXP</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#050505] text-[#F5F5F5] flex flex-col">
      {/* Top Bar Contract: Brand wordmark — 4 single-line links — 1 primary acid-lime CTA */}
      <header className="sticky top-0 z-40 h-16 border-b border-[#222222] bg-[#050505]/95 backdrop-blur-sm px-5 lg:px-8 flex items-center justify-between gap-8">
        <div className="flex items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="lg:hidden p-1.5 text-[#A3A3A3] hover:text-white"
            aria-label="Open navigation menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="font-display text-[26px] tracking-wide leading-none whitespace-nowrap shrink-0"
          >
            <span className="text-white">REVIEW</span>
            <span className="text-[#D4FF00]">PROOF</span>
          </button>
        </div>

        <nav
          className="hidden md:flex items-center gap-8 font-mono text-xs tracking-[0.12em] uppercase"
          aria-label="Primary navigation"
        >
          {TOP_NAV_LINKS.map((link) => {
            const active = page === link.id;
            return (
              <button
                key={link.id}
                type="button"
                onClick={() => handleNavigate(link.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-[#D4FF00] border-b border-[#D4FF00]'
                    : 'text-[#D4D4D4] hover:text-white'
                }`}
              >
                {link.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => handleOpenImport('proofline')}
            className="btn-primary px-5 py-2.5 text-xs whitespace-nowrap shrink-0"
          >
            Import Review
          </button>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {/* Desktop Workbench Sidebar */}
        <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:top-16 lg:bottom-0 lg:left-0 border-r border-[#202020] bg-[#080808]">
          {sidebarContent}
        </aside>

        {/* Mobile Sidebar Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="w-64 bg-[#080808] border-r border-[#202020] h-full shadow-2xl">
              {sidebarContent}
            </div>
            <button
              type="button"
              className="flex-1 bg-black/75"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Dismiss navigation drawer"
            />
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
          {page !== 'dashboard' && (
            <div className="border-b border-[#1D1D1D] bg-[#080808] px-5 lg:px-10 py-2.5 flex items-center justify-between gap-4 text-[11px] font-mono">
              <div className="flex items-center gap-2 text-[#737373] truncate">
                <span className="text-[#A3A3A3]">REVIEWPROOF</span>
                <span>/</span>
                <span className="uppercase">{currentNav.section}</span>
                <span>/</span>
                <span className="text-[#D4FF00] uppercase">{currentNav.label}</span>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="text-[#A3A3A3] hover:text-[#D4FF00] transition-colors whitespace-nowrap"
              >
                {auth.authenticated ? `SESSION: ${auth.actor}` : 'READ-ONLY · SIGN IN'}
              </button>
            </div>
          )}

          <main
            className={`flex-1 w-full mx-auto ${
              page === 'dashboard'
                ? 'max-w-[1480px]'
                : 'px-5 py-7 lg:px-10 lg:py-9 max-w-[1440px]'
            }`}
          >
            {page === 'dashboard' && (
              <DashboardView
                refreshKey={refreshKey}
                onNavigate={handleNavigate}
                onOpenImport={() => handleOpenImport('proofline')}
              />
            )}

            {page === 'experiments' && (
              <ExperimentsView
                experiments={experiments}
                token={auth.token}
                onRequireAuth={() => setAuthModalOpen(true)}
                onNavigate={handleNavigate}
                onSelectExperimentForResults={(expId) => {
                  setSelectedExperimentId(expId);
                  setPage('results');
                }}
                onRefresh={triggerRefresh}
              />
            )}

            {page === 'create_experiment' && (
              <CreateExperimentView
                cases={cases}
                token={auth.token}
                onRequireAuth={() => setAuthModalOpen(true)}
                onCreated={(expId) => {
                  triggerRefresh();
                  setSelectedExperimentId(expId);
                  setPage('experiments');
                }}
              />
            )}

            {page === 'cases' && (
              <CasesView
                cases={cases}
                token={auth.token}
                onRequireAuth={() => setAuthModalOpen(true)}
                onRefresh={triggerRefresh}
              />
            )}

            {page === 'providers' && (
              <ProvidersView
                experiments={experiments}
                cases={cases}
                token={auth.token}
                onRequireAuth={() => setAuthModalOpen(true)}
                onOpenImport={(prov) => handleOpenImport(prov)}
                onRefresh={triggerRefresh}
              />
            )}

            {page === 'results' && (
              <ReviewResultsView
                experiments={experiments}
                selectedExperimentId={selectedExperimentId}
                onSelectExperiment={setSelectedExperimentId}
                refreshKey={refreshKey}
              />
            )}

            {page === 'findings' && (
              <FindingExplorerView
                cases={cases}
                refreshKey={refreshKey}
                onInspectEvidence={handleInspectEvidence}
              />
            )}

            {page === 'evidence' && (
              <EvidenceVerificationView
                selectedFindingId={selectedFindingId}
                token={auth.token}
                refreshKey={refreshKey}
                onRequireAuth={() => setAuthModalOpen(true)}
                onSelectFinding={setSelectedFindingId}
                onRefresh={triggerRefresh}
              />
            )}

            {page === 'statistics' && (
              <StatisticsView experiments={experiments} refreshKey={refreshKey} />
            )}

            {page === 'proofline' && (
              <ProoflineView
                token={auth.token}
                refreshKey={refreshKey}
                onRequireAuth={() => setAuthModalOpen(true)}
                onOpenProoflineImport={() => handleOpenImport('proofline')}
                onInspectEvidence={handleInspectEvidence}
                onRefresh={triggerRefresh}
              />
            )}

            {page === 'runs' && (
              <RunHistoryView
                token={auth.token}
                refreshKey={refreshKey}
                onRequireAuth={() => setAuthModalOpen(true)}
                onRefresh={triggerRefresh}
              />
            )}

            {page === 'settings' && (
              <SettingsView
                auth={auth}
                refreshKey={refreshKey}
                onOpenAuth={() => setAuthModalOpen(true)}
                onSignOut={() =>
                  setAuth((prev) => ({
                    ...prev,
                    authenticated: false,
                    actor: null,
                    token: null,
                  }))
                }
              />
            )}
          </main>
        </div>
      </div>

      <AuthModal
        open={authModalOpen}
        auth={auth}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(token, actor) => {
          setAuth((prev) => ({
            ...prev,
            authenticated: true,
            actor,
            configured: true,
            token,
          }));
          triggerRefresh();
        }}
      />

      <ImportReviewModal
        open={importModalOpen}
        token={auth.token}
        experiments={experiments}
        cases={cases}
        defaultExperimentId={selectedExperimentId !== 'all' ? selectedExperimentId : undefined}
        defaultProvider={importProvider}
        onRequireAuth={() => setAuthModalOpen(true)}
        onClose={() => setImportModalOpen(false)}
        onImported={triggerRefresh}
      />
    </div>
  );
}
