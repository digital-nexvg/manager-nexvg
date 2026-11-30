import assert from 'node:assert/strict';
import test from 'node:test';
import {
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
