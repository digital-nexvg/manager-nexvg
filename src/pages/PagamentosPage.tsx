import { useEffect, useMemo, useRef, useState } from 'react';
import { MonthlyPaymentForm } from '../components/pagamentos/MonthlyPaymentForm';
import { PaymentList } from '../components/pagamentos/PaymentList';
import { StructurePaymentForm } from '../components/pagamentos/StructurePaymentForm';
import { ExpensePanel } from '../components/pagamentos/ExpensePanel';
import { ClientFilters } from '../components/clientes/ClientFilters';
import {
  addPaymentsToClient,
  BillingRefreshError,
  deletePaymentFromClient,
  fetchClientsFromApi,
  getCachedClients,
  saveRecurringContract,
  updatePaymentInClient,
} from '../services/clientService';
import type { Client, Payment } from '../types';
import { generateId } from '../utils/id';
import { getClientStatusKey } from '../utils/clientStatus';
import { defaultClientFilters, filterAndSortClients } from '../utils/clientFilters';

function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

function getTodayLocal(): string {
  return formatLocalDate(new Date());
}

function getCurrentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getDateForMonthDay(month: string, day: number): string {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  return `${month}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

function getClientRateForMonth(client: Client | undefined, month: string) {
  const rates = client?.recurringContract?.rates ?? [];
  const effectiveRates = rates.filter((rate) => rate.effectiveFrom <= month);

  return effectiveRates[effectiveRates.length - 1] ?? rates[0];
}

function getMonthKeyFromDateValue(dateValue: string): string {
  const parsedDate = new Date(`${dateValue}T00:00:00`);

  return `${parsedDate.getFullYear()}-${String(parsedDate.getMonth() + 1).padStart(2, '0')}`;
}

function parseMoneyInput(value: string): number {
  const normalizedValue = value.replace(/\s/g, '').replace(',', '.');
  const parsedValue = Number(normalizedValue);

  return Number.isFinite(parsedValue) ? parsedValue : 0;
}

const today = getTodayLocal();

const buildStructureSchedule = (startDate: string, quantity: number): string[] => {
  const baseDate = new Date(`${startDate}T00:00:00`);
  const schedule: string[] = [];

  for (let index = 0; index < quantity; index += 1) {
    const nextDate = new Date(baseDate);
    nextDate.setDate(baseDate.getDate() + index * 7);
    schedule.push(formatLocalDate(nextDate));
  }

  return schedule;
};

export function PagamentosPage() {
  const [clients, setClients] = useState<Client[]>(getCachedClients);
  const [clientsStatus, setClientsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const clientsRequestId = useRef(0);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [filters, setFilters] = useState(defaultClientFilters);
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'overdue' | 'unvalidated'>('all');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [paymentMode, setPaymentMode] = useState<'structure' | 'monthly' | 'resource'>('structure');
  const [isBillingOpen, setIsBillingOpen] = useState(false);
  const [isClientsVisible, setIsClientsVisible] = useState(false);
  const [isExpensesVisible, setIsExpensesVisible] = useState(false);
  const [structureValue, setStructureValue] = useState(0);
  const [installmentsQuantity, setInstallmentsQuantity] = useState(1);
  const [startDate, setStartDate] = useState(today);
  const [scheduleDates, setScheduleDates] = useState<string[]>([today]);
  const [resourceName, setResourceName] = useState('');
  const [paymentReason, setPaymentReason] = useState('');
  const [monthlyPromotionalValue, setMonthlyPromotionalValue] = useState(0);
  const [monthlyFixedValue, setMonthlyFixedValue] = useState(0);
  const [monthlyContinuationValue, setMonthlyContinuationValue] = useState(0);
  const [dueDate, setDueDate] = useState(today);
  const [monthlyContractMonth, setMonthlyContractMonth] = useState(getCurrentMonthKey());
  const [monthlyContinuation, setMonthlyContinuation] = useState(false);

  useEffect(() => {
    let active = true;
    const refreshClients = async () => {
      const currentRequest = ++clientsRequestId.current;
      setClientsStatus('loading');
      try {
        const nextClients = await fetchClientsFromApi();
        if (!active || currentRequest !== clientsRequestId.current) return;
        setClients(nextClients);
        setClientsStatus('ready');
      } catch (error) {
        if (!active || currentRequest !== clientsRequestId.current) return;
        console.error('Não foi possível atualizar os clientes:', error);
        setClientsStatus('error');
      }
    };

    void refreshClients();
    window.addEventListener('nexvg-storage-update', refreshClients);

    return () => {
      active = false;
      window.removeEventListener('nexvg-storage-update', refreshClients);
    };
  }, [refreshVersion]);

  const selectedClient = useMemo(
    () => clients.find((client) => client.id === selectedClientId) ?? null,
    [clients, selectedClientId],
  );
  const segments = useMemo(
    () => [...new Set(clients.map((client) => client.segment).filter((segment): segment is string => Boolean(segment)))]
      .sort((first, second) => first.localeCompare(second, 'pt-BR')),
    [clients],
  );
  const filteredClients = useMemo(() => filterAndSortClients(clients, filters).filter((client) => {
    if (paymentFilter === 'all') return true;
    return client.payments.some((payment) => {
      if (payment.paid) return false;
      if (paymentFilter === 'unvalidated') return payment.forecastStatus === 'projection';
      if (payment.forecastStatus === 'projection') return false;
      return paymentFilter === 'pending' || Boolean(payment.dueDate && payment.dueDate < getTodayLocal());
    });
  }), [clients, filters, paymentFilter]);

  const handleAddPayment = (clientId: string) => {
    setSelectedClientId(clientId);
    setPaymentMode('monthly');
  };

  const handleBillingError = (error: unknown, fallback: string) => {
    console.error(fallback, error);
    if (error instanceof BillingRefreshError) setClientsStatus('error');
    alert(error instanceof Error ? error.message : fallback);
  };

  const handleSubmitStructure = async () => {
    if (!selectedClientId || !scheduleDates.length) {
      return;
    }

    const contractMonth = getMonthKeyFromDateValue(startDate);
    const isResource = paymentMode === 'resource';
    const resourceLabel = resourceName.trim();
    const structureGroupId = isResource ? undefined : generateId();

    const payments: Payment[] = scheduleDates.map((date, index) => ({
      id: generateId(),
      description: isResource
        ? `Adicionar Recurso: ${resourceLabel || 'Recurso'}${scheduleDates.length > 1 ? ` (${index + 1})` : ''}`
        : `Cobrança da estrutura ${index + 1}`,
      reason: paymentReason.trim(),
      value: Number(structureValue),
      dueDate: date,
      month: date.slice(0, 7),
      createdMonth: contractMonth,
      structureGroupId,
      paymentDate: '',
      paid: false,
    }));

    try {
      const nextClients = await addPaymentsToClient(selectedClientId, payments);
      setClients(nextClients);
    } catch (error) {
      handleBillingError(error, 'Não foi possível salvar a cobrança.');
      if (!(error instanceof BillingRefreshError)) return;
    }
    setStructureValue(0);
    setInstallmentsQuantity(1);
    setStartDate(today);
    setResourceName('');
    setPaymentReason('');
    setScheduleDates([today]);
  };

  const handleSubmitMonthly = async () => {
    if (!selectedClientId) {
      alert('Selecione uma empresa antes de salvar a mensalidade.');
      return;
    }

    try {
      const effectiveFrom = monthlyContinuation ? dueDate.slice(0, 7) : monthlyContractMonth;
      const nextClients = await saveRecurringContract(selectedClientId, {
        effectiveFrom,
        promotionalValue: monthlyContinuation ? monthlyContinuationValue : monthlyPromotionalValue,
        fixedValue: monthlyContinuation ? monthlyContinuationValue : monthlyFixedValue,
        dueDay: Number(dueDate.slice(-2)),
        reason: monthlyContinuation
          ? getClientRateForMonth(selectedClient ?? undefined, effectiveFrom)?.reason ?? ''
          : paymentReason.trim(),
        continuation: monthlyContinuation,
      });
      setClients(nextClients);
    } catch (error) {
      handleBillingError(error, 'Não foi possível salvar o contrato mensal.');
      if (!(error instanceof BillingRefreshError)) return;
    }
    setMonthlyPromotionalValue(0);
    setMonthlyFixedValue(0);
    setMonthlyContinuationValue(0);
    setPaymentReason('');
    setDueDate(today);
    setMonthlyContractMonth(getCurrentMonthKey());
    setMonthlyContinuation(false);
  };

  const handleTogglePayment = async (clientId: string, paymentId: string, paid: boolean, paymentDate?: string) => {
    const confirmedPaymentDate = paid ? paymentDate || today : '';

    try {
      const nextClients = await updatePaymentInClient(clientId, paymentId, {
        paid,
        paymentDate: confirmedPaymentDate,
      });
      setClients(nextClients);
    } catch (error) {
      handleBillingError(error, 'Não foi possível atualizar o pagamento.');
    }
  };

  const handleDeletePayment = async (clientId: string, paymentId: string) => {
    const previousClients = clients;
    const nextClients = previousClients.map((client) =>
      client.id === clientId
        ? { ...client, payments: client.payments.filter((payment) => payment.id !== paymentId) }
        : client,
    );

    setClients(nextClients);

    try {
      const refreshedClients = await deletePaymentFromClient(clientId, paymentId);
      clientsRequestId.current += 1;
      setClients(refreshedClients);
      setClientsStatus('ready');
      if (refreshedClients.some((client) =>
        client.id === clientId && client.payments.some((payment) => payment.id === paymentId),
      )) {
        console.error('A cobrança excluída ainda consta na resposta do servidor.', { clientId, paymentId });
        alert('Não foi possível confirmar a exclusão: a cobrança ainda aparece no servidor. Verifique a atualização do sistema e tente novamente.');
      }
    } catch (error) {
      if (error instanceof BillingRefreshError) {
        clientsRequestId.current += 1;
      } else {
        setClients(previousClients);
      }
      handleBillingError(error, 'Não foi possível excluir a mensalidade. Tente novamente.');
    }
  };

  const handleSetManualValidation = async (clientId: string, paymentId: string, manuallyValidated: boolean) => {
    try {
      const nextClients = await updatePaymentInClient(clientId, paymentId, { manuallyValidated });
      setClients(nextClients);
    } catch (error) {
      handleBillingError(error, 'Não foi possível alterar a validação da mensalidade.');
    }
  };

  const handleUpdatePaymentReason = async (clientId: string, paymentId: string, reason: string) => {
    try {
      const nextClients = await updatePaymentInClient(clientId, paymentId, { reason });
      setClients(nextClients);
    } catch (error) {
      handleBillingError(error, 'Não foi possível salvar o motivo da cobrança. Tente novamente.');
    }
  };

  return (
    <section className="payments-page" id="financeiro">
      <div className="payments-page__header">
        <div>
          <p className="section-tag">Financeiro</p>
          <h1>Financeiro</h1>
        </div>
      </div>

      <div className="payments-page__content">
        {clientsStatus !== 'ready' ? (
          <p className="manager-data-status" role="status">
            {clientsStatus === 'loading'
              ? 'Atualizando clientes; dados salvos podem estar desatualizados e alterações de cobranças estão desativadas.'
              : 'Não foi possível atualizar os clientes. Dados salvos podem estar desatualizados; alterações de cobranças estão desativadas.'}
            {clientsStatus === 'error' ? (
              <button type="button" className="btn btn--secondary btn--small" onClick={() => setRefreshVersion((current) => current + 1)}>
                Tentar novamente
              </button>
            ) : null}
          </p>
        ) : null}
        <div className="payments-page__hero">
          <div className="payments-page__hero-copy">
            <h2>Cobranças e pagamentos</h2>
            <p>Acompanhe clientes, mensalidades e despesas.</p>
          </div>

          <div className="payments-page__actions">
            <button type="button" className="btn btn--secondary" onClick={() => setIsClientsVisible((current) => !current)}>
              {isClientsVisible ? 'Fechar clientes' : 'Clientes'}
            </button>
            <button type="button" className="btn btn--primary" onClick={() => setIsBillingOpen((current) => !current)}>
              {isBillingOpen ? 'Fechar cobrança' : 'Iniciar cobrança'}
            </button>
            <button type="button" className="btn btn--secondary" onClick={() => setIsExpensesVisible((current) => !current)}>
              {isExpensesVisible ? 'Fechar despesas' : 'Despesas'}
            </button>
          </div>
        </div>

        {isClientsVisible ? (
          <div className="payments-page__list-card">
            <div className="clients-page__list-head">
              <div>
                <h2>Carteira financeira</h2>
                <p className="manager-results" aria-live="polite">{filteredClients.length} de {clients.length} clientes</p>
              </div>
              <button type="button" className="btn btn--ghost btn--small" onClick={() => {
                setFilters(defaultClientFilters);
                setPaymentFilter('all');
              }}>Limpar filtros</button>
            </div>
            <ClientFilters value={filters} segments={segments} onChange={setFilters} />
            <div className="manager-quick-filter">
              <span>Cobranças</span>
              {([
                ['all', 'Todas'],
                ['pending', 'Em aberto'],
                ['overdue', 'Vencidas'],
                ['unvalidated', 'Não validadas'],
              ] as const).map(([value, label]) => (
                <button key={value} type="button" className={`manager-filter-chip${paymentFilter === value ? ' is-active' : ''}`}
                  aria-pressed={paymentFilter === value} onClick={() => setPaymentFilter(value)}>{label}</button>
              ))}
            </div>
            {filteredClients.map((client) => (
              <PaymentList
                key={client.id}
                client={client}
                readOnly={clientsStatus !== 'ready'}
                onAddPayment={handleAddPayment}
                onSetManualValidation={handleSetManualValidation}
                onTogglePayment={handleTogglePayment}
                onDeletePayment={handleDeletePayment}
                onUpdatePaymentReason={handleUpdatePaymentReason}
              />
            ))}
            {!filteredClients.length && clientsStatus === 'ready' ? <p className="empty-state">Nenhum cliente encontrado para os filtros selecionados.</p> : null}
          </div>
        ) : null}

        {isBillingOpen ? (
          <div className="payments-page__form-card">
            <>
              <div className="payments-page__form-top">
                <div className="payments-page__tabs">
                  <button
                    type="button"
                    className={`btn ${paymentMode === 'structure' ? 'btn--primary' : 'btn--secondary'}`}
                    onClick={() => {
                      setPaymentMode('structure');
                      setMonthlyContinuation(false);
                    }}
                  >
                    Cobrança da estrutura
                  </button>
                  <button
                    type="button"
                    className={`btn ${paymentMode === 'monthly' ? 'btn--primary' : 'btn--secondary'}`}
                    onClick={() => {
                      setPaymentMode('monthly');
                      if (selectedClient && (selectedClient.status !== 'active' || selectedClient.billingType !== 'monthly' || getClientStatusKey(selectedClient) === 'inactive')) {
                        setSelectedClientId(null);
                      }
                    }}
                  >
                    Mensalidade
                  </button>
                  <button
                    type="button"
                    className={`btn ${paymentMode === 'resource' ? 'btn--primary' : 'btn--secondary'}`}
                    onClick={() => {
                      setPaymentMode('resource');
                      setMonthlyContinuation(false);
                    }}
                  >
                    Adicionar Recurso
                  </button>
                </div>

                <button type="button" className="btn btn--ghost" onClick={() => setIsBillingOpen(false)}>
                  Fechar
                </button>
              </div>

              <div className="payments-page__form-head">
                <div>
                  <p className="section-tag">Criação</p>
                  <h2>{selectedClient ? `Registrar cobrança para ${selectedClient.companyName}` : 'Selecione um cliente'}</h2>
                </div>
                <div className="payments-page__form-badge">
                  {selectedClient ? 'Fluxo em tempo real' : 'Escolha o cliente'}
                </div>
              </div>

              {paymentMode === 'structure' ? (
                <StructurePaymentForm
                  clients={clients}
                  disabled={clientsStatus !== 'ready'}
                  selectedClientId={selectedClientId}
                  installmentValue={structureValue}
                  installmentsQuantity={installmentsQuantity}
                  startDate={startDate}
                  scheduleDates={scheduleDates}
                  reason={paymentReason}
                  onReasonChange={setPaymentReason}
                  onSelectedClientIdChange={(clientId) => setSelectedClientId(clientId || null)}
                  onInstallmentValueChange={(value) => setStructureValue(Number(value))}
                  onInstallmentsQuantityChange={(value) => {
                    const parsed = Number(value);
                    setInstallmentsQuantity(parsed || 1);
                    setScheduleDates(buildStructureSchedule(startDate, parsed || 1));
                  }}
                  onStartDateChange={(value) => {
                    setStartDate(value);
                    setScheduleDates(buildStructureSchedule(value, installmentsQuantity));
                  }}
                  onScheduleDateChange={(index, value) => {
                    setScheduleDates((current) => {
                      const next = [...current];
                      next[index] = value;
                      return next;
                    });
                  }}
                  onGenerateSchedule={() => {
                    setScheduleDates(buildStructureSchedule(startDate, installmentsQuantity));
                  }}
                  onSubmit={handleSubmitStructure}
                />
              ) : paymentMode === 'resource' ? (
                <StructurePaymentForm
                  mode="resource"
                  clients={clients}
                  disabled={clientsStatus !== 'ready'}
                  selectedClientId={selectedClientId}
                  installmentValue={structureValue}
                  installmentsQuantity={installmentsQuantity}
                  startDate={startDate}
                  scheduleDates={scheduleDates}
                  reason={paymentReason}
                  onReasonChange={setPaymentReason}
                  resourceName={resourceName}
                  onResourceNameChange={(value) => setResourceName(value)}
                  onSelectedClientIdChange={(clientId) => setSelectedClientId(clientId || null)}
                  onInstallmentValueChange={(value) => setStructureValue(Number(value))}
                  onInstallmentsQuantityChange={(value) => {
                    const parsed = Number(value);
                    setInstallmentsQuantity(parsed || 1);
                    setScheduleDates(buildStructureSchedule(startDate, parsed || 1));
                  }}
                  onStartDateChange={(value) => {
                    setStartDate(value);
                    setScheduleDates(buildStructureSchedule(value, installmentsQuantity));
                  }}
                  onScheduleDateChange={(index, value) => {
                    setScheduleDates((current) => {
                      const next = [...current];
                      next[index] = value;
                      return next;
                    });
                  }}
                  onGenerateSchedule={() => {
                    setScheduleDates(buildStructureSchedule(startDate, installmentsQuantity));
                  }}
                  onSubmit={handleSubmitStructure}
                />
              ) : (
                <MonthlyPaymentForm
                  disabled={clientsStatus !== 'ready'}
                  clients={clients.filter(
                    (client) => client.status === 'active' && client.billingType === 'monthly' && getClientStatusKey(client) !== 'inactive',
                  )}
                  selectedClientId={selectedClientId}
                  dueDate={dueDate}
                  contractMonth={monthlyContractMonth}
                  promotionalValue={monthlyPromotionalValue}
                  fixedValue={monthlyFixedValue}
                  continuationValue={monthlyContinuationValue}
                  reason={paymentReason}
                  continuation={monthlyContinuation}
                  onSelectedClientIdChange={(clientId) => {
                    setSelectedClientId(clientId || null);
                    setMonthlyContinuation(false);
                    const selected = clients.find((client) => client.id === clientId);
                    const rate = getClientRateForMonth(selected, monthlyContractMonth);

                    if (rate) {
                      setMonthlyPromotionalValue(rate.promotionalValue);
                      setMonthlyFixedValue(rate.fixedValue);
                      setDueDate(getDateForMonthDay(monthlyContractMonth, rate.dueDay));
                      setPaymentReason(rate.reason ?? '');
                    } else {
                      setMonthlyPromotionalValue(0);
                      setMonthlyFixedValue(0);
                      setDueDate(today);
                      setPaymentReason('');
                    }
                  }}
                  onDueDateChange={(value) => {
                    setDueDate(value);
                    if (monthlyContinuation && value) setMonthlyContractMonth(value.slice(0, 7));
                  }}
                  onContractMonthChange={(value) => {
                    setMonthlyContractMonth(value);
                    if (!value) return;
                    const rate = getClientRateForMonth(selectedClient ?? undefined, value);

                    if (rate) {
                      setMonthlyPromotionalValue(rate.promotionalValue);
                      setMonthlyFixedValue(rate.fixedValue);
                      setDueDate(getDateForMonthDay(value, rate.dueDay));
                      setPaymentReason(rate.reason ?? '');
                    } else if (dueDate) {
                      setDueDate(getDateForMonthDay(value, Number(dueDate.slice(-2))));
                    }
                  }}
                  onPromotionalValueChange={(value) => setMonthlyPromotionalValue(parseMoneyInput(value))}
                  onFixedValueChange={(value) => setMonthlyFixedValue(parseMoneyInput(value))}
                  onContinuationValueChange={(value) => setMonthlyContinuationValue(parseMoneyInput(value))}
                  onReasonChange={setPaymentReason}
                  onContinuationChange={(value) => {
                    setMonthlyContinuation(value);
                    if (value) {
                      setMonthlyContinuationValue(monthlyPromotionalValue);
                      if (dueDate) setMonthlyContractMonth(dueDate.slice(0, 7));
                    }
                  }}
                  onSubmit={handleSubmitMonthly}
                />
              )}
            </>
          </div>
        ) : null}

        {isExpensesVisible ? <ExpensePanel /> : null}
      </div>
    </section>
  );
}
