import { Fragment, useState, type ReactNode } from 'react';
import type { Client } from '../../types';
import { formatDate } from '../../utils/formatters';
import { PaymentDetailsModal } from './PaymentDetailsModal';
import { ClientJourneyModal } from './ClientJourneyModal';
import { getJourneyStatusLabel } from '../../utils/clientJourney';
import { getClientStatusKey, getClientStatusLabel } from '../../utils/clientStatus';

type ClientTableProps = {
  clients: Client[];
  onEdit: (client: Client) => void;
  onDelete: (id: string) => void;
  onSaveJourney: (client: Client) => void;
  editingId?: string | null;
  renderEditor?: () => ReactNode;
};

export function ClientTable({ clients, onEdit, onDelete, onSaveJourney, editingId, renderEditor }: ClientTableProps) {
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [journeyClient, setJourneyClient] = useState<Client | null>(null);
  const [clientToDelete, setClientToDelete] = useState<Client | null>(null);
  const [expandedClientId, setExpandedClientId] = useState<string | null>(null);

  const handleConfirmDelete = () => {
    if (clientToDelete) {
      onDelete(clientToDelete.id);
      setClientToDelete(null);
    }
  };

  const handleEdit = (client: Client) => {
    setExpandedClientId(client.id);
    onEdit(client);
  };

  if (!clients.length) {
    return <p className="empty-state">Nenhum cliente encontrado.</p>;
  }

  return (
    <div className="client-table-wrapper">
      <table className="client-table">
        <thead>
          <tr>
            <th>Empresa</th>
            <th>Tipo</th>
            <th>Segmento</th>
            <th>Situação</th>
            <th>Cadastro</th>
          </tr>
        </thead>

        <tbody>
          {clients.map((client) => {
            const isExpanded = expandedClientId === client.id || editingId === client.id;
            const pendingPayments = client.payments.filter((payment) => !payment.paid && payment.forecastStatus !== 'projection');
            const nextPayment = pendingPayments
              .slice()
              .sort((first, second) => new Date(first.dueDate).getTime() - new Date(second.dueDate).getTime())[0];

            return (
              <Fragment key={client.id}>
              <tr className={`client-table__summary-row${getClientStatusKey(client) === 'inactive' ? ' is-inactive' : ''}`}>
                <td>
                  <button
                    type="button"
                    className="btn btn--ghost client-table__name-trigger"
                    aria-expanded={isExpanded}
                    aria-controls={isExpanded ? `client-details-${client.id}` : undefined}
                    aria-label={`${client.companyName}: ${isExpanded ? 'ocultar' : 'ver'} detalhes`}
                    onClick={() => setExpandedClientId((current) => (current === client.id ? null : client.id))}
                  >
                    {client.companyName}
                  </button>
                  <span className="client-table__responsible">{client.responsible || 'Sem responsável'}</span>
                </td>
                <td><span className={`client-type client-type--${client.billingType}`}>{client.billingType === 'hybrid' ? 'Híbrido' : 'Mensalista'}</span></td>
                <td>{client.segment || '—'}</td>
                <td>
                  <span className={`status-badge status-badge--${getClientStatusKey(client)}`}>
                    {getClientStatusLabel(client)}
                  </span>
                </td>
                <td>{client.createdAt ? formatDate(client.createdAt.slice(0, 10)) : '—'}</td>
              </tr>
              {isExpanded ? (
                <tr className="client-table__details-row">
                  <td colSpan={5} className="client-table__details-cell">
                    <div className="client-table__details" id={`client-details-${client.id}`}>
                      <div className="client-table__details-grid">
                        <div className="client-table__detail">
                          <span>Responsável</span>
                          <strong>{client.responsible || '—'}</strong>
                        </div>
                        <div className="client-table__detail">
                          <span>WhatsApp</span>
                          <strong>{client.whatsapp || '—'}</strong>
                        </div>
                        <div className="client-table__detail">
                          <span>E-mail</span>
                          <strong>{client.email || '—'}</strong>
                        </div>
                        <div className="client-table__detail">
                          <span>Endereço</span>
                          <strong>{client.address || '—'}</strong>
                        </div>
                        <div className="client-table__detail">
                          <span>Segmento</span>
                          <strong>{client.segment || '—'}</strong>
                        </div>
                        <div className="client-table__detail">
                          <span>Tipo de cliente</span>
                          <strong>{client.billingType === 'hybrid' ? 'Híbrido' : 'Mensalista'}</strong>
                        </div>
                        <div className="client-table__detail">
                          <span>Próxima etapa</span>
                          <strong>{getJourneyStatusLabel(client.journey)}</strong>
                        </div>
                        <div className="client-table__detail client-table__detail--full">
                          <span>Observações</span>
                          <strong>{client.observations || '—'}</strong>
                        </div>
                        <div className="client-table__detail client-table__detail--full">
                          <span>Próximo pagamento</span>
                          {nextPayment ? (
                            <button
                              type="button"
                              className="btn btn--ghost payment-table__trigger"
                              onClick={() => setSelectedClient(client)}
                            >
                              {formatDate(nextPayment.dueDate)} • R$ {nextPayment.value.toFixed(2)}
                            </button>
                          ) : (
                            <strong>Não há pagamentos pendentes</strong>
                          )}
                        </div>
                      </div>

                      <div className="table-actions">
                        <button type="button" className="btn btn--secondary" onClick={() => setJourneyClient(client)}>
                          Ver andamento
                        </button>
                        <button type="button" className="btn btn--secondary" onClick={() => setSelectedClient(client)}>
                          Pagamentos
                        </button>
                        <button type="button" className="btn btn--ghost" onClick={() => handleEdit(client)}>
                          Editar
                        </button>
                        <button type="button" className="btn btn--danger" onClick={() => setClientToDelete(client)}>
                          Excluir
                        </button>
                      </div>

                      {editingId === client.id && renderEditor ? renderEditor() : null}
                    </div>
                  </td>
                </tr>
              ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>

      {clientToDelete && (
        <div className="confirmation-modal" role="dialog" aria-modal="true">
          <div className="confirmation-modal__card">
            <h3>Tem certeza que quer remover?</h3>
            <p>Essa ação removerá o cliente e todos os dados associados.</p>
            <div className="confirmation-modal__actions">
              <button type="button" className="btn btn--secondary" onClick={() => setClientToDelete(null)}>
                Cancelar
              </button>
              <button type="button" className="btn btn--danger" onClick={handleConfirmDelete}>
                Remover
              </button>
            </div>
          </div>
        </div>
      )}

      <PaymentDetailsModal isOpen={Boolean(selectedClient)} client={selectedClient} onClose={() => setSelectedClient(null)} />

      <ClientJourneyModal
        isOpen={Boolean(journeyClient)}
        client={journeyClient}
        onClose={() => setJourneyClient(null)}
        onSave={onSaveJourney}
        onEditClient={handleEdit}
      />
    </div>
  );
}
