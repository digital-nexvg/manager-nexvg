import type { Client, Payment } from '../types';
import { normalizeClientJourney } from '../utils/clientJourney';
import { generateId } from '../utils/id';
import { api } from './api';
import { notifyStorageUpdate, readStorage, writeStorage, writeStorageSilently } from './storage';

const CLIENTS_STORAGE_KEY = 'nexvg-clients';
let latestClientRequest = 0;

export function getCachedClients(): Client[] {
  const storedClients = readStorage<Client[]>(CLIENTS_STORAGE_KEY, []);
  return Array.isArray(storedClients) ? storedClients.map(normalizeClient) : [];
}

function persistClients(clients: Client[]): void {
  writeStorage(CLIENTS_STORAGE_KEY, clients.map(normalizeClient));
}

// Caches the API response locally without notifying listeners, since a read shouldn't trigger a refetch storm.
function cacheClients(clients: Client[]): void {
  writeStorageSilently(CLIENTS_STORAGE_KEY, clients.map(normalizeClient));
}

export async function fetchClientsFromApi(): Promise<Client[]> {
  const requestId = ++latestClientRequest;
  const clients = await api.get<Client[]>('/api/clients');
  if (!Array.isArray(clients)) {
    throw new Error('Resposta inválida ao carregar clientes.');
  }
  const normalized = clients.map(normalizeClient);
  if (requestId === latestClientRequest) {
    try {
      cacheClients(normalized);
    } catch (error) {
      console.warn('Não foi possível salvar o cache de clientes:', error);
    }
  }
  return normalized;
}

function normalizeClient(client: Partial<Client> & { id?: string }): Client {
  return {
    id: client.id ?? generateId(),
    createdAt: client.createdAt,
    companyName: client.companyName ?? '',
    responsible: client.responsible ?? '',
    whatsapp: client.whatsapp ?? '',
    customStatus: client.customStatus ?? '',
    email: client.email ?? '',
    address: client.address ?? '',
    observations: client.observations ?? '',
    segment: client.segment ?? '',
    status: client.status ?? 'active',
    billingType: client.billingType ?? 'monthly',
    payments: (client.payments ?? []).map((payment) => ({
      id: payment.id ?? generateId(),
      description: payment.description ?? '',
      reason: payment.reason ?? '',
      value: payment.value ?? 0,
      promotionalValue: payment.promotionalValue ?? payment.value ?? 0,
      fixedValue: payment.fixedValue ?? payment.value ?? 0,
      dueDate: payment.dueDate ?? '',
      paymentDate: payment.paymentDate ?? '',
      month: payment.month ?? '',
      createdMonth: payment.createdMonth ?? '',
      structureGroupId: payment.structureGroupId,
      paid: Boolean(payment.paid),
      status: payment.status ?? (payment.paid ? 'paid' : 'pending'),
      recurringContractId: payment.recurringContractId,
      forecastStatus: payment.forecastStatus,
      manuallyValidated: payment.manuallyValidated,
    })),
    recurringContract: client.recurringContract
      ? {
          ...client.recurringContract,
          rates: client.recurringContract.rates.map((rate) => ({
            ...rate,
            fixedValue: Number(rate.fixedValue),
            promotionalValue: Number(rate.promotionalValue),
          })),
        }
      : undefined,
    journey: normalizeClientJourney(client.journey),
  };
}

export async function getClients(): Promise<Client[]> {
  const storedClients = getCachedClients();

  try {
    return await fetchClientsFromApi();
  } catch (error) {
    console.warn('Falling back to stored client data:', error);
    return storedClients;
  }
}

export async function saveClients(clients: Client[]): Promise<void> {
  const normalized = clients.map(normalizeClient);

  for (const client of normalized) {
    await api.put(`/api/clients/${client.id}`, client);
  }
}

export async function createClient(client: Client): Promise<Client> {
  const normalized = normalizeClient(client);
  const payload = {
    companyName: normalized.companyName,
    responsible: normalized.responsible,
    whatsapp: normalized.whatsapp ?? '',
    email: normalized.email ?? '',
    address: normalized.address ?? '',
    observations: normalized.observations ?? '',
    segment: normalized.segment ?? '',
    status: normalized.status,
    billingType: normalized.billingType,
    customStatus: normalized.customStatus ?? '',
    journey: {
      notes: normalized.journey?.notes ?? '',
      removedStepIds: normalized.journey?.removedStepIds ?? [],
      steps: (normalized.journey?.steps ?? []).map((step) => ({
        id: step.id,
        label: step.label,
        done: step.done,
        doneAt: step.doneAt ?? '',
        dueDate: step.dueDate ?? '',
      })),
    },
  };

  const created = await api.post<{ id: string }>('/api/clients', payload);
  try {
    const refreshedClients = await fetchClientsFromApi();
    notifyStorageUpdate();
    return refreshedClients.find((item) => item.id === created?.id) ?? { ...normalized, id: created?.id ?? normalized.id };
  } catch {
    const nextClient = { ...normalized, id: created?.id ?? normalized.id };
    const nextClients = [...getCachedClients(), nextClient];
    persistClients(nextClients);
    notifyStorageUpdate();
    return nextClient;
  }
}

export async function updateClient(client: Client): Promise<Client> {
  const normalized = normalizeClient(client);
  const payload = {
    companyName: normalized.companyName,
    responsible: normalized.responsible,
    whatsapp: normalized.whatsapp ?? '',
    email: normalized.email ?? '',
    address: normalized.address ?? '',
    observations: normalized.observations ?? '',
    segment: normalized.segment ?? '',
    status: normalized.status,
    billingType: normalized.billingType,
    customStatus: normalized.customStatus ?? '',
    journey: {
      notes: normalized.journey?.notes ?? '',
      removedStepIds: normalized.journey?.removedStepIds ?? [],
      steps: (normalized.journey?.steps ?? []).map((step) => ({
        id: step.id,
        label: step.label,
        done: step.done,
        doneAt: step.doneAt ?? '',
        dueDate: step.dueDate ?? '',
      })),
    },
  };

  await api.put(`/api/clients/${normalized.id}`, payload);

  try {
    const refreshedClients = await fetchClientsFromApi();
    notifyStorageUpdate();
    return refreshedClients.find((item) => item.id === normalized.id) ?? normalized;
  } catch {
    const nextClients = getCachedClients().map((storedClient) => (storedClient.id === normalized.id ? normalized : storedClient));
    persistClients(nextClients);
    notifyStorageUpdate();
    return normalized;
  }
}

export async function deleteClient(id: string): Promise<void> {
  await api.delete(`/api/clients/${id}`);
  try {
    await fetchClientsFromApi();
  } catch {
    const nextClients = getCachedClients().filter((client) => client.id !== id);
    persistClients(nextClients);
  }
  notifyStorageUpdate();
}

export async function addPaymentToClient(clientId: string, payment: Payment): Promise<Client[]> {
  return addPaymentsToClient(clientId, [payment]);
}

export class BillingRefreshError extends Error {
  constructor() {
    super('A alteração foi salva, mas não foi possível atualizar os dados. Tente atualizar antes de continuar.');
    this.name = 'BillingRefreshError';
  }
}

async function refreshAfterBillingChange(): Promise<Client[]> {
  try {
    return await fetchClientsFromApi();
  } catch (error) {
    console.error('Falha ao atualizar clientes após alteração financeira:', error);
    throw new BillingRefreshError();
  }
}

export async function addPaymentsToClient(clientId: string, payments: Payment[]): Promise<Client[]> {
  await api.post(`/api/clients/${clientId}/payments`, payments);
  return refreshAfterBillingChange();
}

export async function updatePaymentInClient(clientId: string, paymentId: string, changes: Partial<Payment>): Promise<Client[]> {
  await api.patch(`/api/clients/${clientId}/payments/${paymentId}`, changes);
  return refreshAfterBillingChange();
}

export async function deletePaymentFromClient(clientId: string, paymentId: string): Promise<Client[]> {
  await api.delete(`/api/clients/${clientId}/payments/${paymentId}`);
  return refreshAfterBillingChange();
}

export async function saveRecurringContract(
  clientId: string,
  contract: {
    effectiveFrom: string;
    contractMonth?: string;
    promotionalValue: number;
    fixedValue: number;
    dueDay: number;
    reason?: string;
    continuation?: boolean;
  },
): Promise<Client[]> {
  await api.post(`/api/clients/${clientId}/recurring-contract`, contract);
  return refreshAfterBillingChange();
}
