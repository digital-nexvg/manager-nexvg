import { useMemo, useState } from 'react';
import type { DashboardMetric } from '../../types';
import { DashboardCard } from './DashboardCard';
import { DashboardGrid } from './DashboardGrid';
import { DashboardHeader } from './DashboardHeader';
import { DashboardMetricModal } from './DashboardMetricModal';
import { FinancialOverview } from './FinancialOverview';
import { getDashboardSections } from '../../services/dashboardService';
import { useCachedDashboardData } from '../../hooks/useCachedDashboardData';

function getMonthTitle(date: Date): string {
  return `Mês ${date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}`;
}

type DashboardOverviewProps = {
  onToggleMenu?: () => void;
  isMobile?: boolean;
  mobileMenu?: React.ReactNode;
};

export function DashboardOverview({ onToggleMenu, isMobile = false, mobileMenu }: DashboardOverviewProps) {
  const { data: cachedSections, status, retry } = useCachedDashboardData('nexvg-dashboard-sections-v1', getDashboardSections);
  const [selectedMetric, setSelectedMetric] = useState<{ sectionTitle: string; metric: DashboardMetric } | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>(getMonthTitle(new Date()));
  const [viewMode, setViewMode] = useState<'mensal' | 'geral'>('mensal');

  const monthSections = useMemo(() => (cachedSections ?? []).filter((section) => section.title.startsWith('Mês ')), [cachedSections]);
  const currentMonthTitle = getMonthTitle(new Date());
  const currentMonthIndex = useMemo(() => {
    const index = monthSections.findIndex((section) => section.title === currentMonthTitle);
    return index >= 0 ? index : 0;
  }, [currentMonthTitle, monthSections]);
  const visibleMonthSections = useMemo(() => monthSections.slice(currentMonthIndex, currentMonthIndex + 1), [currentMonthIndex, monthSections]);
  const selectedSection = monthSections.find((section) => section.title === selectedMonth) ?? visibleMonthSections[0] ?? monthSections[0] ?? null;
  const selectedIndex = monthSections.findIndex((section) => section.title === selectedSection?.title);

  return (
    <section className="dashboard-shell" id="dashboard">
      <DashboardHeader
        title="NEXVG Manager"
        subtitle="Resumo financeiro e operacional em um só lugar."
        logoSrc="/logo.png"
        onToggleMenu={onToggleMenu}
        isMobile={isMobile}
        mobileMenu={mobileMenu}
        statusText={viewMode === 'geral' ? 'Visão geral' : status === 'ready' ? 'Atualizado agora' : status === 'loading' ? 'Atualizando...' : 'Atualização indisponível'}
      />

      {viewMode === 'mensal' && status !== 'ready' ? (
        <p className="manager-data-status" role="status">
          {status === 'loading'
            ? cachedSections ? 'Atualizando dados salvos; os valores podem estar desatualizados.' : 'Carregando dados...'
            : cachedSections ? 'Não foi possível atualizar. Exibindo dados salvos que podem estar desatualizados.' : 'Não foi possível carregar os dados.'}
          {status === 'error' ? <button type="button" className="btn btn--secondary btn--small" onClick={retry}>Tentar novamente</button> : null}
        </p>
      ) : null}

      <div className="dashboard-view-toggle" role="tablist" aria-label="Alternar visão do dashboard">
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'mensal'}
          className={`btn ${viewMode === 'mensal' ? 'btn--primary' : 'btn--secondary'}`}
          onClick={() => setViewMode('mensal')}
        >
          Visão mensal
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'geral'}
          className={`btn ${viewMode === 'geral' ? 'btn--primary' : 'btn--secondary'}`}
          onClick={() => setViewMode('geral')}
        >
          Visão geral
        </button>
      </div>

      {viewMode === 'geral' ? (
        <FinancialOverview />
      ) : (
        <>
          <div className="manager-month-picker">
            <label htmlFor="dashboard-month">Competência</label>
            <button type="button" className="btn btn--secondary btn--small" aria-label="Mês anterior"
              disabled={selectedIndex <= 0} onClick={() => setSelectedMonth(monthSections[selectedIndex - 1].title)}>‹</button>
            <select id="dashboard-month" value={selectedSection?.title ?? ''} onChange={(event) => setSelectedMonth(event.target.value)}>
              {monthSections.map((section) => <option key={section.title} value={section.title}>{section.title.replace('Mês ', '')}</option>)}
            </select>
            <button type="button" className="btn btn--secondary btn--small" aria-label="Próximo mês"
              disabled={selectedIndex < 0 || selectedIndex >= monthSections.length - 1}
              onClick={() => setSelectedMonth(monthSections[selectedIndex + 1].title)}>›</button>
            {selectedSection?.title !== currentMonthTitle ? (
              <button type="button" className="btn btn--ghost btn--small" onClick={() => setSelectedMonth(currentMonthTitle)}>Mês atual</button>
            ) : null}
          </div>

      {selectedSection ? (
        <div className="dashboard-section">
          <h2 className="dashboard-section__title">{selectedSection.title}</h2>
          <DashboardGrid>
            {selectedSection.metrics.map((metric) => (
              <DashboardCard
                key={`${selectedSection.title}-${metric.title}`}
                title={metric.title}
                value={String(metric.value)}
                subtitle={metric.subtitle}
                icon={metric.icon}
                tone={metric.tone}
                onClick={() => setSelectedMetric({ sectionTitle: selectedSection.title, metric })}
              />
            ))}
          </DashboardGrid>
        </div>
      ) : null}
        </>
      )}

      <DashboardMetricModal
        isOpen={Boolean(selectedMetric)}
        metric={selectedMetric?.metric ?? null}
        title={selectedMetric?.sectionTitle ?? 'Resumo'}
        onClose={() => setSelectedMetric(null)}
      />
    </section>
  );
}
