import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getCompletedStructureCompetences,
  getClientSuspensionReason,
  getForecastStatus,
  getNextCompetence,
  getNextMonthForecastStatus,
  getPaymentValue,
  getPreviousCompetence,
  isUnpayableProjection,
  listCompetences,
  shouldReactivateAfterRecentPayment,
  shouldSuspendForMissingPayment,
} from './recurringBillingRules';

test('advances competence across year boundary without duplicate months', () => {
  assert.equal(getNextCompetence('2026-12'), '2027-01');
  assert.equal(getPreviousCompetence('2027-01'), '2026-12');
  const competences = listCompetences('2026-12', '2027-02');
  assert.deepEqual(competences, ['2026-12', '2027-01', '2027-02']);
  assert.equal(new Set(competences).size, competences.length);
});

test('only a paid preceding competence validates the next month', () => {
  assert.equal(getForecastStatus('2026-11', '2026-11', false), 'initial');
  assert.equal(getForecastStatus('2026-12', '2026-11', true), 'validated');
  assert.equal(getForecastStatus('2026-12', '2026-11', false), 'projection');
  assert.equal(getForecastStatus('2027-01', '2026-11', false), 'projection');
  assert.equal(getNextMonthForecastStatus(true), 'validated');
  assert.equal(getNextMonthForecastStatus(false), 'projection');
  assert.equal(shouldSuspendForMissingPayment('2026-11', '2026-10', false), false);
  assert.equal(shouldSuspendForMissingPayment('2026-11', '2026-11', false), true);
  assert.equal(shouldSuspendForMissingPayment('2026-11', '2026-11', true), false);
  assert.equal(shouldSuspendForMissingPayment('2026-11', '2026-10', false, true), false);
  assert.equal(isUnpayableProjection('projection', false, '2026-11', '2026-11'), false);
  assert.equal(isUnpayableProjection('projection', false, '2026-12', '2026-11'), true);
});

test('late payments use fixed price and timely payments use promotional price', () => {
  assert.equal(getPaymentValue(true, '2026-11-10', '2026-11-15', 80, 100, 75), 80);
  assert.equal(getPaymentValue(true, '2026-11-16', '2026-11-15', 80, 100, 75), 100);
  assert.equal(getPaymentValue(false, null, '2026-11-15', 80, 100, 75), 80);
});

test('a structure validates continuity only after every installment is paid', () => {
  const installments = [
    {
      clientId: 'client-1',
      description: 'Cobrança da estrutura 1',
      structureGroupId: 'structure-1',
      createdMonth: '2026-11',
      month: '2026-11',
      dueDate: '2026-11-10',
      paymentDate: '2026-11-10',
      paid: true,
    },
    {
      clientId: 'client-1',
      description: 'Cobrança da estrutura 2',
      structureGroupId: 'structure-1',
      createdMonth: '2026-11',
      month: '2026-11',
      dueDate: '2026-11-20',
      paymentDate: null,
      paid: false,
    },
  ];

  assert.deepEqual(getCompletedStructureCompetences(installments), new Set());

  installments[1].paid = true;
  installments[1].paymentDate = '2026-11-21';
  const completedCompetences = getCompletedStructureCompetences(installments);
  assert.equal(completedCompetences.has('client-1::2026-11'), true);
  assert.equal(getNextCompetence('2026-11'), '2026-12');
  assert.equal(getNextMonthForecastStatus(completedCompetences.has('client-1::2026-11')), 'validated');
  assert.equal(getNextMonthForecastStatus(completedCompetences.has('client-1::2026-12')), 'projection');
});

test('separate structure schedules for one client complete independently', () => {
  const completedCompetences = getCompletedStructureCompetences([
    {
      clientId: 'client-1',
      description: 'Cobrança da estrutura 1',
      structureGroupId: 'completed-structure',
      createdMonth: '2026-11',
      month: '2026-11',
      dueDate: '2026-11-10',
      paymentDate: '2026-11-10',
      paid: true,
    },
    {
      clientId: 'client-1',
      description: 'Cobrança da estrutura 1',
      structureGroupId: 'pending-structure',
      createdMonth: '2026-11',
      month: '2026-11',
      dueDate: '2026-11-20',
      paymentDate: null,
      paid: false,
    },
  ]);

  assert.equal(completedCompetences.has('client-1::2026-11'), true);
});

test('a structure completed in December validates January across the year boundary', () => {
  const completedCompetences = getCompletedStructureCompetences([
    {
      clientId: 'client-1',
      description: 'Cobrança da estrutura 1',
      createdMonth: '2026-11',
      month: '2026-11',
      dueDate: '2026-11-30',
      paymentDate: '2026-12-02',
      paid: true,
    },
  ]);

  assert.equal(completedCompetences.has('client-1::2026-12'), true);
  assert.equal(getNextCompetence('2026-12'), '2027-01');
  assert.equal(getNextMonthForecastStatus(completedCompetences.has('client-1::2026-12')), 'validated');
});

test('a recent paid competence can reactivate a nonpayment suspension', () => {
  assert.equal(shouldReactivateAfterRecentPayment('inactive', 'nonpayment', '2026-12', '2026-12', '2027-01'), true);
  assert.equal(shouldReactivateAfterRecentPayment('inactive', 'nonpayment', '2027-01', '2026-12', '2027-01'), true);
  assert.equal(shouldReactivateAfterRecentPayment('inactive', 'nonpayment', '2027-02', '2026-12', '2027-01'), false);
  assert.equal(shouldReactivateAfterRecentPayment('inactive', 'nonpayment', '2026-11', '2026-12', '2027-01'), false);
  assert.equal(shouldReactivateAfterRecentPayment('inactive', 'client_inactive', '2026-12', '2026-12', '2027-01'), false);
});

test('cancellation and inactive status suspend contract continuity', () => {
  assert.equal(getClientSuspensionReason('active', true), 'cancelled');
  assert.equal(getClientSuspensionReason('inactive', false), 'client_inactive');
  assert.equal(getClientSuspensionReason('active', false), null);
});
