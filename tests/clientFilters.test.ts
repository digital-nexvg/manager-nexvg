import assert from 'node:assert/strict';
import test from 'node:test';
import type { Client } from '../src/types';
import { defaultClientFilters, filterAndSortClients } from '../src/utils/clientFilters';

const clients: Client[] = [
  { id: 'a', companyName: 'Alfa', responsible: 'Ana', status: 'active', billingType: 'hybrid', segment: 'Saúde', createdAt: '2026-01-01T10:00:00Z', payments: [] },
  { id: 'b', companyName: 'Beta', responsible: 'Bruno', status: 'inactive', billingType: 'monthly', segment: 'Saúde', createdAt: '2026-03-01T10:00:00Z', payments: [] },
  { id: 'c', companyName: 'Casa', responsible: 'Cris', status: 'waiting-entry', billingType: 'hybrid', segment: 'Varejo', createdAt: '2026-02-01T10:00:00Z', payments: [] },
  { id: 'd', companyName: 'Delta', responsible: 'Dora', status: 'inactive', billingType: 'hybrid', payments: [] },
];

test('filters by status, type, segment and search together', () => {
  const result = filterAndSortClients(clients, {
    ...defaultClientFilters, status: 'inactive', billingType: 'monthly', segment: 'Saúde', search: 'BRUNO',
  });
  assert.deepEqual(result.map((client) => client.id), ['b']);
  assert.deepEqual(filterAndSortClients(clients, { ...defaultClientFilters, status: 'waiting-entry' }).map((client) => client.id), ['c']);
  assert.deepEqual(filterAndSortClients(clients, { ...defaultClientFilters, billingType: 'hybrid', segment: 'Varejo' }).map((client) => client.id), ['c']);
});

test('sorts by registration date or name without moving undated clients ahead of dated records', () => {
  assert.deepEqual(filterAndSortClients(clients, defaultClientFilters).map((client) => client.id), ['b', 'c', 'a', 'd']);
  assert.deepEqual(filterAndSortClients(clients, { ...defaultClientFilters, order: 'oldest' }).map((client) => client.id), ['a', 'c', 'b', 'd']);
  assert.deepEqual(filterAndSortClients(clients, { ...defaultClientFilters, order: 'name' }).map((client) => client.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(clients.map((client) => client.id), ['a', 'b', 'c', 'd']);
});
