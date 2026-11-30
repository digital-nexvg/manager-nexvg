import type { Client } from '../../types';

type MonthlyPaymentFormProps = {
  clients: Client[];
  selectedClientId: string | null;
  dueDate: string;
  contractMonth: string;
  promotionalValue: number;
  fixedValue: number;
  reason: string;
  onSelectedClientIdChange: (clientId: string) => void;
  onDueDateChange: (value: string) => void;
  onContractMonthChange: (value: string) => void;
  onPromotionalValueChange: (value: string) => void;
  onFixedValueChange: (value: string) => void;
  onReasonChange: (value: string) => void;
  onSubmit: () => void;
};

export function MonthlyPaymentForm({
  clients,
  selectedClientId,
  dueDate,
  contractMonth,
  promotionalValue,
  fixedValue,
  reason,
  onSelectedClientIdChange,
  onDueDateChange,
  onContractMonthChange,
  onPromotionalValueChange,
  onFixedValueChange,
  onReasonChange,
  onSubmit,
}: MonthlyPaymentFormProps) {
  const selectedClient = clients.find((client) => client.id === selectedClientId);
  const contractNeedsReview = selectedClient?.recurringContract?.requiresReview ?? false;
  const hasContract = Boolean(selectedClient?.recurringContract);

  return (
    <form
      className="monthly-payment-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="monthly-payment-form__table" role="table" aria-label="Cadastro de mensalidade">
        <div className="monthly-payment-form__table-head" role="row">
          <span role="columnheader">Empresa</span>
          <span role="columnheader">Mês do contrato</span>
          <span role="columnheader">Data de vencimento</span>
          <span role="columnheader">Valor promocional</span>
          <span role="columnheader">Valor fixo</span>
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

          <label className="monthly-payment-form__table-cell" role="row">
            <span className="monthly-payment-form__mobile-label">Mês do contrato</span>
            <input type="month" value={contractMonth} onChange={(event) => onContractMonthChange(event.target.value)} />
          </label>

          <label className="monthly-payment-form__table-cell" role="row">
            <span className="monthly-payment-form__mobile-label">Data de vencimento</span>
            <input type="date" value={dueDate} onChange={(event) => onDueDateChange(event.target.value)} />
          </label>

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
        </div>
      </div>

      {contractNeedsReview ? (
        <p className="payment-contract-review">
          Este valor foi sugerido pelo histórico de cobranças. Revise os valores antes de confirmar o contrato e gerar as previsões.
        </p>
      ) : null}

      <label className="payment-reason-field">
        <span>Motivo da cobrança (opcional)</span>
        <input
          type="text"
          value={reason}
          onChange={(event) => onReasonChange(event.target.value)}
          placeholder="Ex: mensalidade do plano contratado..."
        />
      </label>

      <div className="monthly-payment-form__actions">
        <button type="submit" className="btn btn--primary">
          {contractNeedsReview
            ? 'Confirmar contrato e gerar previsões'
            : hasContract
              ? 'Salvar alterações da mensalidade'
              : 'Criar contrato e gerar previsões'}
        </button>
      </div>
    </form>
  );
}
