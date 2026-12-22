import { useState } from 'react';
import type { Client, Payment } from '../../types';
import { formatDate, parseDateOnly } from '../../utils/formatters';
import { getClientStatusKey, getClientStatusLabel } from '../../utils/clientStatus';

type PaymentListProps = {
  client: Client;
  readOnly?: boolean;
  onAddPayment: (clientId: string) => void;
  onTogglePayment: (clientId: string, paymentId: string, paid: boolean, paymentDate?: string) => void;
  onSetManualValidation: (clientId: string, paymentId: string, validate: boolean) => void;
  onDeletePayment: (clientId: string, paymentId: string) => void;
  onUpdatePaymentReason: (clientId: string, paymentId: string, reason: string) => void;
};

type PaymentMonthGroup = {
  key: string;
  payments: Payment[];
  total: number;
  projectionTotal: number;
  projectionCount: number;
};

function groupPaymentsByMonth(payments: Payment[]): PaymentMonthGroup[] {
  const groups = new Map<string, Payment[]>();

  payments.forEach((payment) => {
    const candidate = payment.month || payment.dueDate.slice(0, 7);
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(candidate) ? candidate : 'sem-mes';
    groups.set(month, [...(groups.get(month) ?? []), payment]);
  });

  return [...groups.entries()]
    .map(([key, monthlyPayments]) => ({
      key,
      payments: monthlyPayments,
      total: monthlyPayments
        .filter((payment) => payment.forecastStatus !== 'projection' || payment.paid)
        .reduce((sum, payment) => sum + payment.value, 0),
      projectionTotal: monthlyPayments
        .filter((payment) => payment.forecastStatus === 'projection' && !payment.paid)
        .reduce((sum, payment) => sum + (payment.fixedValue ?? payment.value), 0),
      projectionCount: monthlyPayments.filter(
        (payment) => payment.forecastStatus === 'projection' && !payment.paid,
      ).length,
    }))
    .sort((first, second) => first.key.localeCompare(second.key));
}

function formatMonth(month: string): string {
  if (month === 'sem-mes') {
    return 'Mês não informado';
  }

  return new Date(`${month}-01T00:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
}

function getStatus(payment: Payment) {
  if (payment.paid) {
    return 'paid';
  }

  const today = parseDateOnly(getTodayLocal());
  const dueDate = parseDateOnly(payment.dueDate);
  const diffInDays = Math.ceil((dueDate.getTime() - today.getTime()) / 86400000);

  if (diffInDays < 0) {
    return 'overdue';
  }

  return 'pending';
}

function getTodayLocal(): string {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
}

export function PaymentList({ client, readOnly = false, onTogglePayment, onSetManualValidation, onDeletePayment, onUpdatePaymentReason }: PaymentListProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [selectedYear, setSelectedYear] = useState(() => String(new Date().getFullYear()));
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [reasonDraft, setReasonDraft] = useState('');
  const [paymentToConfirm, setPaymentToConfirm] = useState<Payment | null>(null);
  const [paymentToDelete, setPaymentToDelete] = useState<Payment | null>(null);
  const [paymentDate, setPaymentDate] = useState(getTodayLocal);
  const isProjection = (payment: Payment) =>
    payment.forecastStatus === 'projection' && !payment.paid;
  const pendingPayments = client.payments.filter((payment) => !payment.paid && !isProjection(payment));
  const pendingValue = pendingPayments.reduce((sum, payment) => sum + payment.value, 0);
  const nextDuePayment = pendingPayments
    .slice()
    .sort((first, second) => new Date(first.dueDate).getTime() - new Date(second.dueDate).getTime())[0];
  const monthlyGroups = groupPaymentsByMonth(client.payments);
  const currentYear = new Date().getFullYear();
  const years = [...new Set([
    String(currentYear),
    String(currentYear + 1),
    ...monthlyGroups.map((group) => group.key === 'sem-mes' ? 'sem-ano' : group.key.slice(0, 4)),
  ])].sort((first, second) => first.localeCompare(second));
  const visibleGroups = monthlyGroups.filter((group) =>
    selectedYear === 'sem-ano' ? group.key === 'sem-mes' : group.key.startsWith(`${selectedYear}-`),
  );
  return (
    <section className={`payment-list${getClientStatusKey(client) === 'inactive' ? ' payment-list--inactive' : ''}`}>
      <div className="payment-list__header">
        <div className="payment-list__header-main">
          <div className="payment-list__company-line">
            <h3>{client.companyName}</h3>
            <p>{client.responsible}</p>
            <span className={`client-type client-type--${client.billingType}`}>{client.billingType === 'hybrid' ? 'Híbrido' : 'Mensalista'}</span>
            <span className={`status-badge status-badge--${getClientStatusKey(client)}`}>{getClientStatusLabel(client)}</span>
          </div>

          <div className="payment-list__summary-inline-group">
            <span className="payment-list__summary-inline">Valor pendente: {formatCurrency(pendingValue)}</span>
            <span className="payment-list__summary-inline">
              Proximo vencimento: {nextDuePayment ? formatDate(nextDuePayment.dueDate) : '—'}
            </span>
          </div>
        </div>

        <button type="button" className="btn btn--primary" onClick={() => setIsExpanded((current) => !current)}>
          {isExpanded ? 'Ocultar' : 'Acessar informações'}
        </button>
      </div>

      {isExpanded && (
        <div className="payment-list__body">
          {client.payments.length === 0 ? (
            <p className="empty-state">Este cliente ainda não possui pagamentos.</p>
          ) : (
            <div className="payment-list__years">
              <div className="payment-list__year-tabs" aria-label="Ano das cobranças">
                {years.map((year) => (
                  <button
                    key={year}
                    type="button"
                    className={`btn btn--small ${year === selectedYear ? 'btn--primary' : 'btn--secondary'}`}
                    aria-pressed={year === selectedYear}
                    onClick={() => {
                      setSelectedYear(year);
                      setSelectedMonth(null);
                      setEditingPaymentId(null);
                    }}
                  >
                    {year === 'sem-ano' ? 'Sem data' : year}
                  </button>
                ))}
              </div>
              {!visibleGroups.length ? (
                <p className="empty-state">Nenhuma cobrança em {selectedYear}.</p>
              ) : null}
              {visibleGroups.length ? (
              <>
              <p className="payment-list__scroll-hint">Deslize para o lado para ver os detalhes.</p>
              <div className="payment-list__months-scroll" role="region" aria-label="Cobranças por mês" tabIndex={0}>
              <div className="payment-list__months">
              {visibleGroups.map((group) => {
                const isDetailsVisible = selectedMonth === group.key;
                const paidCount = group.payments.filter((payment) => payment.paid).length;
                const openCount = group.payments.length - paidCount - group.projectionCount;

                return (
                  <section key={group.key} className="payment-month">
                  <div className="payment-month__summary">
                    <div>
                      <strong>{formatMonth(group.key)}</strong>
                    </div>
                    <span className="payment-month__counts">
                      {paidCount ? `${paidCount} paga${paidCount === 1 ? '' : 's'}` : ''}
                      {paidCount && (openCount || group.projectionCount) ? ' · ' : ''}
                      {openCount ? `${openCount} em aberto` : ''}
                      {openCount && group.projectionCount ? ' · ' : ''}
                      {group.projectionCount ? `${group.projectionCount} não validada${group.projectionCount === 1 ? '' : 's'}` : ''}
                    </span>
                    <div className="payment-month__totals">
                      {group.total > 0 ? (
                        <strong className="payment-month__total">Cobranças: {formatCurrency(group.total)}</strong>
                      ) : null}
                      {group.projectionTotal > 0 ? (
                        <strong className="payment-month__total">
                          Projeções: {formatCurrency(group.projectionTotal)}
                        </strong>
                      ) : null}
                    </div>
                      <button
                        type="button"
                        className="btn btn--secondary btn--small"
                        aria-expanded={isDetailsVisible}
                        aria-label={`${isDetailsVisible ? 'Ocultar detalhes' : 'Ver detalhes'} de ${formatMonth(group.key)}`}
                        onClick={() => setSelectedMonth((current) => (current === group.key ? null : group.key))}
                      >
                        {isDetailsVisible ? 'Ocultar detalhes' : 'Ver detalhes'}
                      </button>
                  </div>

                  {isDetailsVisible ? (
                    <div className="payment-list__rows">
                      {group.payments.map((payment) => {
                        const paymentIsProjection = isProjection(payment);
                        const isValidated = payment.forecastStatus === 'validated' && !payment.paid;
                        const status = paymentIsProjection ? 'projection' : isValidated ? 'validated' : getStatus(payment);
                        const statusLabel = paymentIsProjection
                          ? 'Não validada'
                          : payment.paid
                            ? 'Pago'
                            : isValidated
                              ? payment.manuallyValidated ? 'Validada manualmente' : 'Previsão validada'
                              : status === 'pending'
                                ? 'Em aberto'
                                : 'Vencido';
                        const isEditing = editingPaymentId === payment.id;
                        const displayedValue = paymentIsProjection ? payment.fixedValue ?? payment.value : payment.value;

                        return (
                          <article key={payment.id} className={`payment-row payment-row--${status}`}>
                            <div className="payment-row__main">
                              <div>
                                <strong>
                                  {payment.reason || payment.description} = {formatCurrency(displayedValue)}
                                </strong>
                                <p>{formatDate(payment.dueDate)}</p>
                              </div>

                              {!paymentIsProjection ? (
                                <button
                                  type="button"
                                  className="btn btn--secondary btn--small"
                                  disabled={readOnly}
                                  onClick={() => {
                                    setEditingPaymentId(isEditing ? null : payment.id);
                                    setReasonDraft(payment.reason ?? '');
                                  }}
                                >
                                  {isEditing ? 'Cancelar' : 'Editar'}
                                </button>
                              ) : null}
                            </div>

                            {isEditing ? (
                              <div className="payment-row__reason">
                                <label htmlFor={`payment-reason-${payment.id}`}>Motivo da cobrança</label>
                                <input
                                  id={`payment-reason-${payment.id}`}
                                  type="text"
                                  value={reasonDraft}
                                  placeholder="Ex: Mensalidade Geolocalização"
                                  onChange={(event) => setReasonDraft(event.target.value)}
                                />
                                <button
                                  type="button"
                                  className="btn btn--primary btn--small"
                                  disabled={readOnly}
                                  onClick={() => {
                                    onUpdatePaymentReason(client.id, payment.id, reasonDraft.trim());
                                    setEditingPaymentId(null);
                                  }}
                                >
                                  Salvar
                                </button>
                              </div>
                            ) : null}

                            <div className="payment-row__meta">
                              <label className="payment-row__checkbox">
                                <input
                                  type="checkbox"
                                  checked={payment.paid}
                                  disabled={paymentIsProjection || readOnly}
                                  onChange={(event) => {
                                    if (event.target.checked) {
                                      setPaymentToConfirm(payment);
                                      setPaymentDate(payment.paymentDate || getTodayLocal());
                                      return;
                                    }

                                    onTogglePayment(client.id, payment.id, false);
                                  }}
                                />
                                <span>{payment.paid ? 'Pago' : paymentIsProjection ? 'Projeção' : 'Em aberto'}</span>
                              </label>

                              <span className="payment-row__status">{statusLabel}</span>

                              {payment.description === 'Mensalidade' && !payment.paid && (paymentIsProjection || payment.manuallyValidated) ? (
                                <button
                                  type="button"
                                  className="btn btn--secondary btn--small"
                                  disabled={readOnly}
                                  onClick={() => onSetManualValidation(client.id, payment.id, !payment.manuallyValidated)}
                                >
                                  {payment.manuallyValidated ? 'Desfazer validação manual' : 'Validar manualmente'}
                                </button>
                              ) : null}

                              {!payment.paid ? (
                                <button
                                  type="button"
                                  className="btn btn--danger btn--small"
                                  disabled={readOnly}
                                  onClick={() => setPaymentToDelete(payment)}
                                >
                                  Excluir
                                </button>
                              ) : null}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : null}
                  </section>
                );
              })}

              </div>
              </div>
              </>
              ) : null}
            </div>
          )}
        </div>
      )}

      {paymentToConfirm ? (
        <div className="confirmation-modal" role="dialog" aria-modal="true">
          <div className="confirmation-modal__card">
            <h3>Confirmar pagamento</h3>
            <p>
              Informe a data em que o pagamento foi realmente recebido para calcular o mês correto do valor recebido.
            </p>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 8, textAlign: 'left' }}>
              <span>Data do pagamento</span>
              <input type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} />
            </label>

            <div className="confirmation-modal__actions">
              <button type="button" className="btn btn--secondary" onClick={() => setPaymentToConfirm(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn--primary"
                disabled={readOnly}
                onClick={() => {
                  onTogglePayment(client.id, paymentToConfirm.id, true, paymentDate);
                  setPaymentToConfirm(null);
                }}
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {paymentToDelete ? (
        <div className="confirmation-modal" role="dialog" aria-modal="true" aria-labelledby={`delete-payment-title-${paymentToDelete.id}`}>
          <div className="confirmation-modal__card">
            <h3 id={`delete-payment-title-${paymentToDelete.id}`}>Confirmar exclusão</h3>
            <p>
              Excluir {paymentToDelete.reason || paymentToDelete.description} com vencimento em {formatDate(paymentToDelete.dueDate)}?
              {paymentToDelete.description === 'Mensalidade'
                ? ' A mensalidade não será recriada automaticamente, mas poderá ser cadastrada novamente para esse mês.'
                : ''}
            </p>
            <div className="confirmation-modal__actions">
              <button type="button" className="btn btn--secondary" onClick={() => setPaymentToDelete(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn--danger"
                disabled={readOnly}
                onClick={() => {
                  onDeletePayment(client.id, paymentToDelete.id);
                  setPaymentToDelete(null);
                }}
              >
                Confirmar exclusão
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
