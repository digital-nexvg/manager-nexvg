import type { Client } from '../types';
import { getClientStatusKey, type ClientStatusKey } from './clientStatus';

export type ClientFilters = {
  search: string;
  status: 'all' | ClientStatusKey;
  billingType: 'all' | 'monthly' | 'hybrid';
  segment: string;
  order: 'newest' | 'oldest' | 'name';
};

export const defaultClientFilters: ClientFilters = {
  search: '',
  status: 'all',
  billingType: 'all',
  segment: '',
  order: 'newest',
};

export function filterAndSortClients(clients: Client[], filters: ClientFilters): Client[] {
  const search = filters.search.trim().toLocaleLowerCase('pt-BR');
  return clients
    .filter((client) =>
      (filters.status === 'all' || getClientStatusKey(client) === filters.status) &&
      (filters.billingType === 'all' || client.billingType === filters.billingType) &&
      (!filters.segment || client.segment === filters.segment) &&
      (!search || [client.companyName, client.responsible, client.whatsapp, client.email, client.address]
        .some((value) => value?.toLocaleLowerCase('pt-BR').includes(search))),
    )
    .sort((first, second) => {
      if (filters.order === 'name') {
        return first.companyName.localeCompare(second.companyName, 'pt-BR');
      }
      const firstDate = first.createdAt ? Date.parse(first.createdAt) : NaN;
      const secondDate = second.createdAt ? Date.parse(second.createdAt) : NaN;
      if (!Number.isFinite(firstDate)) return Number.isFinite(secondDate) ? 1 : 0;
      if (!Number.isFinite(secondDate)) return -1;
      return filters.order === 'newest' ? secondDate - firstDate : firstDate - secondDate;
    });
}
