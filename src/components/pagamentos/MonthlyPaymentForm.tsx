import type { Client } from '../../types';

type MonthlyPaymentFormProps = {
  clients: Client[];
  selectedClientId: string | null;
  dueDate: string;
  contractMonth: string;
  promotionalValue: number;
  fixedValue: number;
  continuationValue: number;
  reason: string;
  continuation: boolean;
  disabled?: boolean;
  onSelectedClientIdChange: (clientId: string) => void;
  onDueDateChange: (value: string) => void;
  onContractMonthChange: (value: string) => void;
  onPromotionalValueChange: (value: string) => void;
  onFixedValueChange: (value: string) => void;
  onContinuationValueChange: (value: string) => void;
  onReasonChange: (value: string) => void;
  onContinuationChange: (value: boolean) => void;
  onSubmit: () => void;
};

export function MonthlyPaymentForm({
  clients,
  selectedClientId,
  dueDate,
  contractMonth,
  promotionalValue,
  fixedValue,
  continuationValue,
  reason,
  continuation,
  disabled = false,
  onSelectedClientIdChange,
  onDueDateChange,
  onContractMonthChange,
  onPromotionalValueChange,
  onFixedValueChange,
  onContinuationValueChange,
  onReasonChange,
  onContinuationChange,
  onSubmit,
}: MonthlyPaymentFormProps) {
  const selectedClient = clients.find((client) => client.id === selectedClientId);
  const contractNeedsReview = selectedClient?.recurringContract?.requiresReview ?? false;
  const hasContract = Boolean(selectedClient?.recurringContract);
  const dueDateLabel = continuation || !hasContract || contractNeedsReview
    ? 'Primeiro vencimento'
    : 'Data de vencimento';

  return (
    <form
      className="monthly-payment-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) onSubmit();
      }}
    >
      {selectedClient ? (
        <label className="payment-form__checkbox">
          <input
            type="checkbox"
            checked={continuation}
            onChange={(event) => onContinuationChange(event.target.checked)}
          />
          <span>Dar continuidade às mensalidades existentes</span>
        </label>
      ) : null}
      {continuation && selectedClient ? (
        <p>O mês do primeiro vencimento ficará validado para pagamento. Os próximos serão liberados conforme o pagamento do mês anterior. Se o mês tiver sido excluído, somente ele será recriado; caso contrário, o período não pode conter mensalidades já cadastradas.</p>
      ) : !continuation ? (
        <p>Escolha o primeiro vencimento para definir quando a mensalidade começa. Cobranças anteriores de contratos existentes são mantidas.</p>
      ) : null}
      <div className={`monthly-payment-form__table${continuation ? ' monthly-payment-form__table--continuation' : ''}`} role="table" aria-label="Cadastro de mensalidade">
        <div className="monthly-payment-form__table-head" role="row">
          <span role="columnheader">Empresa</span>
          {!continuation ? <span role="columnheader">Mês do contrato</span> : null}
          <span role="columnheader">{dueDateLabel}</span>
          {continuation ? <span role="columnheader">Valor mensal</span> : (
            <>
              <span role="columnheader">Valor promocional</span>
              <span role="columnheader">Valor fixo</span>
            </>
          )}
        </div>
        <div className="monthly-payment-form__table-body" role="rowgroup">
          <label className="monthly-payment-form__table-cell" role="row">
            <span className="monthly-payment-form__mobile-label">Empresa</span>
            <select value={selectedClientId ?? ''} onChange={(event) => onSelectedClientIdChange(event.target.value)}>
              <option value="">Selecione a empresa</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.companyName}
                </option>
              ))}
            </select>
          </label>

          {!continuation ? (
            <label className="monthly-payment-form__table-cell" role="row">
              <span className="monthly-payment-form__mobile-label">Mês do contrato</span>
              <input required aria-label="Mês do contrato" type="month" value={contractMonth} onChange={(event) => onContractMonthChange(event.target.value)} />
            </label>
          ) : null}

          <label className="monthly-payment-form__table-cell" role="row">
            <span className="monthly-payment-form__mobile-label">{dueDateLabel}</span>
            <input required aria-label={dueDateLabel} type="date" value={dueDate} onChange={(event) => onDueDateChange(event.target.value)} />
          </label>

          {continuation ? (
            <label className="monthly-payment-form__table-cell" role="row">
              <span className="monthly-payment-form__mobile-label">Valor mensal</span>
              <input
                required
                aria-label="Valor mensal"
                type="number"
                min="0"
                step="0.01"
                value={continuationValue}
                onChange={(event) => onContinuationValueChange(event.target.value)}
              />
            </label>
          ) : (
            <>
              <label className="monthly-payment-form__table-cell" role="row">
                <span className="monthly-payment-form__mobile-label">Valor promocional</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={promotionalValue}
                  onChange={(event) => onPromotionalValueChange(event.target.value)}
                />
              </label>

              <label className="monthly-payment-form__table-cell" role="row">
                <span className="monthly-payment-form__mobile-label">Valor fixo após vencimento</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={fixedValue}
                  onChange={(event) => onFixedValueChange(event.target.value)}
                />
              </label>
            </>
          )}
        </div>
      </div>

      {contractNeedsReview ? (
        <p className="payment-contract-review">
          Este valor foi sugerido pelo histórico de cobranças. Revise antes de confirmar o contrato e gerar as previsões.
        </p>
      ) : null}

      {continuation ? <p>O valor mensal será o mesmo antes e após o vencimento.</p> : (
        <label className="payment-reason-field">
          <span>Motivo da cobrança (opcional)</span>
          <input
            type="text"
            value={reason}
            onChange={(event) => onReasonChange(event.target.value)}
            placeholder="Ex: mensalidade do plano contratado..."
          />
        </label>
      )}

      <div className="monthly-payment-form__actions">
        <button type="submit" className="btn btn--primary" disabled={disabled}>
          {continuation
            ? 'Criar continuidade das mensalidades'
            : contractNeedsReview
            ? 'Confirmar contrato e gerar previsões'
            : hasContract
              ? 'Salvar alterações da mensalidade'
              : 'Criar contrato e gerar previsões'}
        </button>
      </div>
    </form>
  );
}
