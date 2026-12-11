import { useEffect, useMemo, useState } from 'react';
import { ClientForm } from '../components/clientes/ClientForm';
import { ClientTable } from '../components/clientes/ClientTable';
import { SegmentForm } from '../components/clientes/SegmentForm';
import { ClientFilters } from '../components/clientes/ClientFilters';
import { createClient, deleteClient, getClients, updateClient } from '../services/clientService';
import { getSegments } from '../services/segmentService';
import type { Client, ClientFormData } from '../types';
import { getClientJourneyCompletionStatus } from '../utils/clientJourney';
import { getClientStatusKey } from '../utils/clientStatus';
import { defaultClientFilters, filterAndSortClients } from '../utils/clientFilters';
import { generateId } from '../utils/id';

const createEmptyForm = (segment = ''): ClientFormData => ({
  companyName: '',
  responsible: '',
  customStatus: 'Novo Cliente',
  whatsapp: '',
  address: '',
  observations: '',
  segment,
  status: 'active',
  billingType: 'monthly',
});

export function ClientesPage() {
  const [clients, setClients] = useState<Client[]>([]);
  const [filters, setFilters] = useState(defaultClientFilters);
  const [formData, setFormData] = useState<ClientFormData>(createEmptyForm());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showSegmentForm, setShowSegmentForm] = useState(false);
  const [isClientsVisible, setIsClientsVisible] = useState(false);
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

  const filteredClients = useMemo(() => filterAndSortClients(clients, filters), [clients, filters]);
  const inactiveCount = clients.filter((client) => getClientStatusKey(client) === 'inactive').length;
  const hybridCount = clients.filter((client) => client.billingType === 'hybrid').length;

  const segmentOptions = useMemo(
    () =>
      Array.from(new Set([...getSegments(), ...clients.map((client) => client.segment ?? '')]))
        .filter(Boolean)
        .sort((first, second) => first.localeCompare(second, 'pt-BR')),
    [clients],
  );

  const handleChange = (field: keyof ClientFormData, value: string) => {
    setFormData((current) => ({ ...current, [field]: value }));
  };

  const resetForm = (keepSegment = false) => {
    setFormData(createEmptyForm(keepSegment ? formData.segment ?? '' : ''));
    setEditingId(null);
    setShowForm(false);
    setShowSegmentForm(false);
  };

  const handleOpenAddClient = () => {
    setShowSegmentForm(false);
    setShowForm(true);
    setEditingId(null);
    setFormData(createEmptyForm(formData.segment ?? ''));
    setIsClientsVisible(true);
  };

  const handleOpenSegmentForm = () => {
    setShowForm(false);
    setShowSegmentForm(true);
    setIsClientsVisible(true);
  };

  const handleSubmit = async () => {
    const existingClient = clients.find((client) => client.id === editingId);

    const payload: Client = {
      id: editingId ?? generateId(),
      createdAt: existingClient?.createdAt,
      ...formData,
      email: existingClient?.email,
      payments: existingClient?.payments ?? [],
      journey: existingClient?.journey,
    };

    try {
      if (editingId) {
        await updateClient(payload);
      } else {
        await createClient(payload);
      }

      const nextClients = await getClients();
      setClients(nextClients);
      resetForm(true);
    } catch (error) {
      console.error('Erro ao salvar cliente:', error);
      const message = error instanceof Error ? error.message : 'Não foi possível salvar o cliente.';
      alert(`Não foi possível salvar o cliente. ${message}`);
    }
  };

  const handleEdit = (client: Client) => {
    setShowSegmentForm(false);
    setEditingId(client.id);
    setShowForm(true);
    setFormData({
      companyName: client.companyName,
      responsible: client.responsible,
      customStatus: client.customStatus ?? '',
      whatsapp: client.whatsapp ?? '',
      address: client.address ?? '',
      observations: client.observations ?? '',
      segment: client.segment ?? '',
      status: client.status,
      billingType: client.billingType,
    });
    setIsClientsVisible(true);
  };

  const handleDelete = async (id: string) => {
    await deleteClient(id);
    const nextClients = await getClients();
    setClients(nextClients);

    if (editingId === id) {
      resetForm();
    }
  };

  const handleSaveJourney = async (client: Client) => {
    await updateClient({
      ...client,
      customStatus: getClientJourneyCompletionStatus(client.journey),
    });
    const nextClients = await getClients();
    setClients(nextClients);
    return nextClients.find((nextClient) => nextClient.id === client.id) ?? client;
  };

  const renderEditor = () => (
    <div className="clients-page__form-card">
      <div className="clients-page__form-head">
        <h2>Editar cliente</h2>
        <button type="button" className="btn btn--ghost btn--close" onClick={() => resetForm()} aria-label="Fechar formulário">
          ×
        </button>
      </div>
      <ClientForm
        formData={formData}
        isEditing
        onChange={handleChange}
        onSubmit={handleSubmit}
        onCancel={resetForm}
      />
    </div>
  );

  return (
    <section className="clients-page" id="clientes">
      <div className="clients-page__header">
        <div>
          <p className="section-tag">Clientes</p>
          <h1>Clientes</h1>
        </div>

        <div className="clients-page__actions">
          <button type="button" className="btn btn--primary" onClick={handleOpenAddClient}>
            + Adicionar cliente
          </button>

          <button type="button" className="btn btn--secondary" onClick={handleOpenSegmentForm}>
            Criar segmento
          </button>
        </div>
      </div>

      <div className="clients-page__content clients-page__content--single">
        <div className="clients-page__hero">
          <div className="clients-page__hero-copy">
            <h2>Carteira de clientes</h2>
            <p>{clients.length} cadastrados · {inactiveCount} inativos · {hybridCount} híbridos</p>
          </div>

          <button type="button" className="btn btn--primary" onClick={() => setIsClientsVisible((current) => !current)}>
            {isClientsVisible ? 'Ocultar clientes' : 'Clientes'}
          </button>
        </div>

        {isClientsVisible ? (
          <>
            {showForm && !editingId ? (
              <div className="clients-page__form-card clients-page__form-card--top">
                <div className="clients-page__form-head">
                  <h2>Adicionar cliente</h2>
                  <button type="button" className="btn btn--ghost btn--close" onClick={() => resetForm()} aria-label="Fechar formulário">
                    ×
                  </button>
                </div>
                <ClientForm
                  formData={formData}
                  isEditing={false}
                  onChange={handleChange}
                  onSubmit={handleSubmit}
                  onCancel={resetForm}
                />
              </div>
            ) : null}

            {showSegmentForm ? (
              <SegmentForm
                onClose={() => setShowSegmentForm(false)}
                onSaved={() => {
                  setShowSegmentForm(false);
                  setIsClientsVisible(true);
                }}
              />
            ) : null}

            <div className="clients-page__table-card">
              <div className="clients-page__list-head">
                <div>
                  <h2>Clientes cadastrados</h2>
                  <p className="manager-results" aria-live="polite">{filteredClients.length} de {clients.length} clientes</p>
                </div>
                <button type="button" className="btn btn--ghost btn--small" onClick={() => setFilters(defaultClientFilters)}>
                  Limpar filtros
                </button>
              </div>

              <ClientFilters value={filters} segments={segmentOptions} onChange={setFilters} />
                <ClientTable
                  clients={filteredClients}
                  onEdit={handleEdit}
                  onDelete={handleDelete}
                  onSaveJourney={handleSaveJourney}
                  editingId={showForm ? editingId : null}
                  renderEditor={renderEditor}
                />
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
