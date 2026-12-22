import assert from 'node:assert/strict';
import test from 'node:test';
import { request, response } from 'express';
import { clientController } from '../controllers/clientController';
import { prisma } from '../config/prisma';
import { getCurrentCompetence, reconcileRecurringContracts, saveRecurringContract, setManualPaymentValidation, updateRecurringPayment } from './recurringBillingService';
import {
  getClientSuspensionReason,
  getForecastEndMonth,
  getForecastStatus,
  getNextCompetence,
  getPaymentValue,
  getPreviousCompetence,
  isUnpayableProjection,
  listCompetences,
} from './recurringBillingRules';

test('rolling forecast includes six months after the current competence', () => {
  const end = getForecastEndMonth('2026-12');
  assert.equal(end, '2027-06');
  assert.deepEqual(listCompetences('2026-12', end), [
    '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06',
  ]);
  assert.equal(getNextCompetence('2026-12'), '2027-01');
  assert.equal(getPreviousCompetence('2027-01'), '2026-12');
  assert.equal(getForecastEndMonth('2027-06'), '2027-12');
});

test('payment of one month validates only the next, including past and current months', () => {
  assert.equal(getForecastStatus('2026-12', '2026-12', false), 'initial');
  assert.equal(getForecastStatus('2027-01', '2026-12', true), 'validated');
  assert.equal(getForecastStatus('2027-02', '2026-12', false), 'projection');
  assert.equal(isUnpayableProjection('projection', false), true);
  assert.equal(isUnpayableProjection('projection', true), false);
  assert.equal(isUnpayableProjection('initial', false), false);
  assert.equal(isUnpayableProjection('validated', false), false);
});

test('late payments use fixed price and timely payments use promotional price', () => {
  assert.equal(getPaymentValue(true, '2026-11-10', '2026-11-15', 80, 100, 75), 80);
  assert.equal(getPaymentValue(true, '2026-11-16', '2026-11-15', 80, 100, 75), 100);
  assert.equal(getPaymentValue(false, null, '2026-11-15', 80, 100, 75), 80);
});

test('cancellation and inactive status suspend contract continuity', () => {
  assert.equal(getClientSuspensionReason('active', true), 'cancelled');
  assert.equal(getClientSuspensionReason('inactive', false), 'client_inactive');
  assert.equal(getClientSuspensionReason('active', false), null);
});

test('paying the first month generates the rolling forecast and validates only the next month', async () => {
  const month = getCurrentCompetence();
  const client = { status: 'active', billingType: 'monthly', journeySteps: [] };
  const contract = {
    id: 'contract', clientId: 'client', startedAtMonth: month, status: 'active',
    requiresReview: false, client, rates: [{
      effectiveFrom: month, fixedValue: 100, promotionalValue: 80, dueDay: 10, reason: null,
    }],
  };
  type MockPayment = {
    id: string; clientId: string; recurringContractId: string; month: string;
    description: string; dueDate: Date; paid: boolean; forecastStatus: string;
    promotionalValue: number; fixedValue: number; value: number;
    manuallyValidated?: boolean;
  };
  const payments: MockPayment[] = [{
    id: 'first', clientId: 'client', recurringContractId: 'contract', month,
    description: 'Mensalidade', dueDate: new Date(`${month}-10T00:00:00Z`),
    paid: false, forecastStatus: 'initial', promotionalValue: 80, fixedValue: 100, value: 80,
  }];
  const contractScopes: Array<string | undefined> = [];
  const legacyScopes: Array<string | undefined> = [];
  const transaction = {
    payment: {
      findFirst: async (args: { where: { id?: string; month?: string; paid?: boolean } }) => {
        const found = payments.find((payment) =>
          args.where.id ? payment.id === args.where.id : payment.month === args.where.month && payment.paid === args.where.paid,
        );
        return found ? { ...found, client, recurringContract: contract } : null;
      },
      findUnique: async (args: { where: { recurringContractId_month: { month: string } } }) =>
        payments.find((payment) => payment.month === args.where.recurringContractId_month.month) ?? null,
      findMany: async (args: { where: { clientId?: string } }) => {
        legacyScopes.push(args.where.clientId);
        return [];
      },
      update: async (args: { where: { id: string }; data: Partial<MockPayment> }) => {
        const found = payments.find((payment) => payment.id === args.where.id);
        assert.ok(found);
        Object.assign(found, args.data);
        return found;
      },
      updateMany: async (args: { where: { id: string }; data: Partial<MockPayment> }) => {
        const found = payments.find((payment) => payment.id === args.where.id && !payment.paid);
        if (!found) return { count: 0 };
        Object.assign(found, args.data);
        return { count: 1 };
      },
      create: async (args: { data: Omit<MockPayment, 'id'> }) => {
        const created = { ...args.data, id: args.data.month };
        payments.push(created);
        return created;
      },
    },
    recurringContract: {
      findMany: async (args: { where: { clientId?: string } }) => {
        contractScopes.push(args.where.clientId);
        return contract.status === 'active' ? [{ ...contract, payments: [...payments] }] : [];
      },
    },
  };
  const originalTransaction = Reflect.get(prisma, '$transaction');
  Reflect.set(prisma, '$transaction', async (callback: (tx: typeof transaction) => Promise<unknown>) => callback(transaction));
  try {
    await updateRecurringPayment('client', 'first', true, `${month}-10`);
    assert.deepEqual(contractScopes, ['client']);
    assert.deepEqual(legacyScopes, ['client']);
    assert.equal(payments.length, 7);
    assert.equal(payments[0].paid, true);
    assert.equal(payments[1].month, getNextCompetence(month));
    assert.equal(payments[1].forecastStatus, 'validated');
    assert.equal(payments[2].forecastStatus, 'projection');
    assert.equal(payments[6].month, getForecastEndMonth(month));
    await assert.rejects(updateRecurringPayment('client', payments[2].id, true), /não validada/);
    await setManualPaymentValidation('client', payments[2].id, true);
    await reconcileRecurringContracts();
    assert.equal(contractScopes[contractScopes.length - 1], undefined);
    assert.equal(legacyScopes[legacyScopes.length - 1], undefined);
    assert.equal(payments[2].forecastStatus, 'validated');
    assert.equal(payments[2].manuallyValidated, true);
    await updateRecurringPayment('client', payments[2].id, true, `${month}-10`);
    assert.equal(payments[2].paid, true);
    assert.equal(payments[3].forecastStatus, 'validated');
    await updateRecurringPayment('client', payments[2].id, false);
    assert.equal(payments[2].forecastStatus, 'validated');
    assert.equal(payments[2].manuallyValidated, true);
    await setManualPaymentValidation('client', payments[2].id, false);
    assert.equal(payments[2].forecastStatus, 'projection');
    await setManualPaymentValidation('client', payments[2].id, true);
    await updateRecurringPayment('client', payments[1].id, true, `${month}-10`);
    await setManualPaymentValidation('client', payments[2].id, false);
    assert.equal(payments[2].forecastStatus, 'validated');
    await assert.rejects(setManualPaymentValidation('client', payments[1].id, false), /mensalidade paga/);
    assert.equal(client.status, 'active');

    client.status = 'inactive';
    contract.status = 'inactive';
    payments.splice(2);
    await updateRecurringPayment('client', payments[1].id, true, `${month}-10`);
    assert.equal(payments[1].paid, true);
    assert.equal(client.status, 'inactive');
    assert.equal(contract.status, 'inactive');
    assert.equal(payments.length, 2);
  } finally {
    Reflect.set(prisma, '$transaction', originalTransaction);
  }
});

test('continuation creates a payable first month without changing history and validates the next on payment', async () => {
  const currentMonth = getCurrentCompetence();
  const start = getPreviousCompetence(currentMonth);
  const oldMonth = getPreviousCompetence(start);
  const client = { status: 'active', billingType: 'monthly', journeySteps: [] };
  const rate = { effectiveFrom: oldMonth, fixedValue: 100, promotionalValue: 80, dueDay: 10, reason: null };
  const contract = { id: 'contract', clientId: 'client', startedAtMonth: oldMonth, status: 'active', requiresReview: false, rates: [rate], client };
  type MockPayment = {
    id: string; clientId: string; recurringContractId: string | null; month: string;
    description: string; dueDate: Date; paid: boolean; forecastStatus: string;
    promotionalValue: number; fixedValue: number; value: number; manuallyValidated: boolean;
  };
  const history: MockPayment = {
    id: 'history', clientId: 'client', recurringContractId: null, month: oldMonth,
    description: 'Mensalidade', dueDate: new Date(`${oldMonth}-10T00:00:00Z`),
    paid: true, forecastStatus: 'initial', promotionalValue: 70, fixedValue: 90, value: 70, manuallyValidated: false,
  };
  const payments: MockPayment[] = [history];
  const transaction = {
    client: { findUnique: async () => client },
    recurringContract: {
      findUnique: async () => contract,
      update: async (args: { data: Partial<typeof contract> }) => Object.assign(contract, args.data),
      findMany: async () => [{ ...contract, payments: payments.filter((payment) => payment.recurringContractId === contract.id) }],
    },
    recurringContractRate: {
      upsert: async (args: { create: typeof rate }) => {
        const newRate = args.create;
        contract.rates.push(newRate);
        return newRate;
      },
    },
    payment: {
      findFirst: async (args: { where: { id?: string; month?: string; paid?: boolean; OR?: unknown } }) => {
        if (args.where.OR) return payments.find((payment) => payment.month >= start) ?? null;
        const payment = payments.find((item) => args.where.id
          ? item.id === args.where.id
          : item.month === args.where.month && (args.where.paid === undefined || item.paid === args.where.paid));
        return payment ? { ...payment, client, recurringContract: payment.recurringContractId ? contract : null } : null;
      },
      findUnique: async (args: { where: { recurringContractId_month: { month: string } } }) =>
        payments.find((payment) => payment.recurringContractId === contract.id && payment.month === args.where.recurringContractId_month.month) ?? null,
      findMany: async () => [],
      create: async (args: { data: Omit<MockPayment, 'id'> }) => {
        const payment = { ...args.data, id: args.data.month };
        payments.push(payment);
        return payment;
      },
      update: async (args: { where: { id: string }; data: Partial<MockPayment> }) => {
        const payment = payments.find((item) => item.id === args.where.id);
        assert.ok(payment);
        return Object.assign(payment, args.data);
      },
    },
  };
  const originalTransaction = Reflect.get(prisma, '$transaction');
  Reflect.set(prisma, '$transaction', async (callback: (tx: typeof transaction) => Promise<unknown>) => callback(transaction));
  try {
    const input = { effectiveFrom: start, fixedValue: 100, promotionalValue: 80, dueDay: 10, continuation: true };
    await assert.rejects(saveRecurringContract('client', { ...input, continuation: false }), /passado/);
    await saveRecurringContract('client', input);
    assert.equal(history.paid, true);
    assert.equal(history.value, 70);
    const first = payments.find((payment) => payment.month === start);
    const second = payments.find((payment) => payment.month === currentMonth);
    assert.ok(first);
    assert.ok(second);
    assert.equal(first.forecastStatus, 'validated');
    assert.equal(first.manuallyValidated, true);
    assert.equal(second.forecastStatus, 'projection');
    assert.equal(payments[payments.length - 1].month, getForecastEndMonth(currentMonth));
    await reconcileRecurringContracts();
    assert.equal(first.forecastStatus, 'validated');
    await updateRecurringPayment('client', first.id, true, `${start}-10`);
    assert.equal(second.forecastStatus, 'validated');
    assert.equal(payments.find((payment) => payment.month === getNextCompetence(currentMonth))?.forecastStatus, 'projection');
    const count = payments.length;
    await assert.rejects(saveRecurringContract('client', input), /Já existe uma mensalidade/);
    assert.equal(payments.length, count);
  } finally {
    Reflect.set(prisma, '$transaction', originalTransaction);
  }
});

test('inactivating a client removes only unpaid unvalidated monthly forecasts', async () => {
  const payments = [
    { id: 'paid', clientId: 'client', description: 'Mensalidade', paid: true, forecastStatus: 'projection' },
    { id: 'initial', clientId: 'client', description: 'Mensalidade', paid: false, forecastStatus: 'initial' },
    { id: 'validated', clientId: 'client', description: 'Mensalidade', paid: false, forecastStatus: 'validated', manuallyValidated: true },
    { id: 'projection', clientId: 'client', description: 'Mensalidade', paid: false, forecastStatus: 'projection' },
    { id: 'structure', clientId: 'client', description: 'Cobrança da estrutura', paid: false, forecastStatus: 'projection' },
  ];
  let contractStatus = 'active';
  const transaction = {
    client: { update: async () => ({ id: 'client', status: 'inactive', billingType: 'monthly' }) },
    recurringContract: {
      findUnique: async () => ({ id: 'contract', requiresReview: false }),
      update: async (args: { data: { status: string } }) => { contractStatus = args.data.status; },
    },
    payment: {
      deleteMany: async (args: { where: { clientId: string; description: string; paid: boolean; forecastStatus: string } }) => {
        for (let index = payments.length - 1; index >= 0; index -= 1) {
          const payment = payments[index];
          if (payment.clientId === args.where.clientId && payment.description === args.where.description &&
              payment.paid === args.where.paid && payment.forecastStatus === args.where.forecastStatus) {
            payments.splice(index, 1);
          }
        }
      },
    },
  };
  const originalTransaction = Reflect.get(prisma, '$transaction');
  Reflect.set(prisma, '$transaction', async (callback: (tx: typeof transaction) => Promise<unknown>) => callback(transaction));
  try {
    const req = Object.assign(Object.create(request), {
      params: { id: 'client' }, body: { status: 'inactive', billingType: 'monthly' },
    });
    const res = Object.assign(Object.create(response), { json: (body: { id: string }) => body });
    let failure: unknown;
    await clientController.update(req, res, (error?: unknown) => { failure = error; });
    assert.equal(failure, undefined);
    assert.equal(contractStatus, 'inactive');
    assert.deepEqual(payments.map((payment) => payment.id), ['paid', 'initial', 'validated', 'structure']);
  } finally {
    Reflect.set(prisma, '$transaction', originalTransaction);
  }
});
