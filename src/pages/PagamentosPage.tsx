import { useEffect, useMemo, useState } from 'react';
import { MonthlyPaymentForm } from '../components/pagamentos/MonthlyPaymentForm';
import { PaymentList } from '../components/pagamentos/PaymentList';
import { StructurePaymentForm } from '../components/pagamentos/StructurePaymentForm';
import { ExpensePanel } from '../components/pagamentos/ExpensePanel';
import { ClientFilters } from '../components/clientes/ClientFilters';
import {
  addPaymentsToClient,
  deletePaymentFromClient,
  getClients,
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
  const [clients, setClients] = useState<Client[]>([]);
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
  const [dueDate, setDueDate] = useState(today);
  const [monthlyContractMonth, setMonthlyContractMonth] = useState(getCurrentMonthKey());
  const [monthlyContinuation, setMonthlyContinuation] = useState(false);

  useEffect(() => {
    const refreshClients = async () => {
      const nextClients = await getClients();
      setClients(nextClients);
    };

    refreshClients();
    window.addEventListener('nexvg-storage-update', refreshClients);

    return () => {
      window.removeEventListener('nexvg-storage-update', refreshClients);
    };
  }, []);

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

    const nextClients = await addPaymentsToClient(selectedClientId, payments);
    setClients(nextClients);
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

    if (monthlyContinuation && dueDate.slice(0, 7) !== monthlyContractMonth) {
      alert('A data de vencimento deve pertencer ao primeiro mês escolhido.');
      return;
    }

    try {
      const nextClients = await saveRecurringContract(selectedClientId, {
        effectiveFrom: monthlyContractMonth,
        promotionalValue: monthlyPromotionalValue,
        fixedValue: monthlyFixedValue,
        dueDay: Number(dueDate.slice(-2)),
        reason: paymentReason.trim(),
        continuation: monthlyContinuation,
      });
      setClients(nextClients);
      setMonthlyPromotionalValue(0);
      setMonthlyFixedValue(0);
      setPaymentReason('');
      setDueDate(monthlyContractMonth
        ? getDateForMonthDay(monthlyContractMonth, Number(today.slice(-2)))
        : today);
      setMonthlyContractMonth(getCurrentMonthKey());
      setMonthlyContinuation(false);
    } catch (error) {
      console.error('Erro ao salvar contrato recorrente:', error);
      const message = error instanceof Error ? error.message : 'Não foi possível salvar o contrato.';
      alert(`Não foi possível salvar o contrato mensal. ${message}`);
    }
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
      console.error('Erro ao atualizar pagamento:', error);
      const message = error instanceof Error ? error.message : 'Não foi possível atualizar o pagamento.';
      alert(message);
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
      await deletePaymentFromClient(clientId, paymentId);
    } catch (error) {
      console.error('Erro ao excluir pagamento:', error);
      setClients(previousClients);
      alert('Não foi possível excluir a mensalidade. Tente novamente.');
    }
  };

  const handleSetManualValidation = async (clientId: string, paymentId: string, manuallyValidated: boolean) => {
    try {
      const nextClients = await updatePaymentInClient(clientId, paymentId, { manuallyValidated });
      setClients(nextClients);
    } catch (error) {
      console.error('Erro ao alterar validação da mensalidade:', error);
      alert(error instanceof Error ? error.message : 'Não foi possível alterar a validação da mensalidade.');
    }
  };

  const handleUpdatePaymentReason = async (clientId: string, paymentId: string, reason: string) => {
    try {
      const nextClients = await updatePaymentInClient(clientId, paymentId, { reason });
      setClients(nextClients);
    } catch (error) {
      console.error('Erro ao atualizar o motivo da cobrança:', error);
      alert('Não foi possível salvar o motivo da cobrança. Tente novamente.');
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
                onAddPayment={handleAddPayment}
                onSetManualValidation={handleSetManualValidation}
                onTogglePayment={handleTogglePayment}
                onDeletePayment={handleDeletePayment}
                onUpdatePaymentReason={handleUpdatePaymentReason}
              />
            ))}
            {!filteredClients.length ? <p className="empty-state">Nenhum cliente encontrado para os filtros selecionados.</p> : null}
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
                  clients={clients.filter(
                    (client) => client.status === 'active' && client.billingType === 'monthly' && getClientStatusKey(client) !== 'inactive',
                  )}
                  selectedClientId={selectedClientId}
                  dueDate={dueDate}
                  contractMonth={monthlyContractMonth}
                  promotionalValue={monthlyPromotionalValue}
                  fixedValue={monthlyFixedValue}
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
                  onDueDateChange={(value) => setDueDate(value)}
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
                  onReasonChange={setPaymentReason}
                  onContinuationChange={setMonthlyContinuation}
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
