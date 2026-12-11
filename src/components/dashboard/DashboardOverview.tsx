import { useEffect, useMemo, useState } from 'react';
import type { DashboardMetric } from '../../types';
import { DashboardCard } from './DashboardCard';
import { DashboardGrid } from './DashboardGrid';
import { DashboardHeader } from './DashboardHeader';
import { DashboardMetricModal } from './DashboardMetricModal';
import { FinancialOverview } from './FinancialOverview';
import { getDashboardSections } from '../../services/dashboardService';

function getMonthTitle(date: Date): string {
  return `Mês ${date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}`;
}

type DashboardOverviewProps = {
  onToggleMenu?: () => void;
  isMobile?: boolean;
  mobileMenu?: React.ReactNode;
};

export function DashboardOverview({ onToggleMenu, isMobile = false, mobileMenu }: DashboardOverviewProps) {
  const [refreshKey] = useState(0);
  const [sections, setSections] = useState<Awaited<ReturnType<typeof getDashboardSections>>>([]);
  const [selectedMetric, setSelectedMetric] = useState<{ sectionTitle: string; metric: DashboardMetric } | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>(getMonthTitle(new Date()));
  const [viewMode, setViewMode] = useState<'mensal' | 'geral'>('mensal');

  useEffect(() => {
    const refresh = async () => {
      try {
        const nextSections = await getDashboardSections();
        setSections(nextSections);
      } catch (error) {
        console.warn('Falha ao carregar o dashboard:', error);
        setSections([
          {
            title: 'Resumo geral',
            metrics: [
              { title: 'Clientes Ativos', value: 0, subtitle: 'Sem dados disponíveis', tone: 'neutral', icon: '✓' },
              { title: 'Clientes Inativos', value: 0, subtitle: 'Sem dados disponíveis', tone: 'neutral', icon: '•' },
            ],
          },
        ]);
      }
    };

    refresh();
    window.addEventListener('nexvg-storage-update', refresh);
    window.addEventListener('nexvg-expenses-update', refresh);

    return () => {
      window.removeEventListener('nexvg-storage-update', refresh);
      window.removeEventListener('nexvg-expenses-update', refresh);
    };
  }, [refreshKey]);

  const monthSections = useMemo(() => sections.filter((section) => section.title.startsWith('Mês ')), [sections]);
  const currentMonthTitle = useMemo(() => getMonthTitle(new Date()), [refreshKey]);
  const currentMonthIndex = useMemo(() => {
    const index = monthSections.findIndex((section) => section.title === currentMonthTitle);
    return index >= 0 ? index : 0;
  }, [currentMonthTitle, monthSections]);
  const visibleMonthSections = useMemo(() => monthSections.slice(currentMonthIndex, currentMonthIndex + 1), [currentMonthIndex, monthSections]);
  const selectedSection = monthSections.find((section) => section.title === selectedMonth) ?? visibleMonthSections[0] ?? monthSections[0] ?? null;
  const selectedIndex = monthSections.findIndex((section) => section.title === selectedSection?.title);

  return (
    <section className="dashboard-shell" id="dashboard" key={refreshKey}>
      <DashboardHeader
        title="NEXVG Manager"
        subtitle="Resumo financeiro e operacional em um só lugar."
        logoSrc="/logo.png"
        onToggleMenu={onToggleMenu}
        isMobile={isMobile}
        mobileMenu={mobileMenu}
      />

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
