import assert from 'node:assert/strict';
import test from 'node:test';
import { request, response } from 'express';
import { clientController } from '../controllers/clientController';
import { prisma } from '../config/prisma';
import { deleteClientPayment, getCurrentCompetence, reconcileRecurringContracts, saveRecurringContract, setManualPaymentValidation, updateRecurringPayment } from './recurringBillingService';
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

test('new contract starts billing in the selected due month and preserves the contract month', async () => {
  const contractMonth = getCurrentCompetence();
  const firstMonth = getNextCompetence(getNextCompetence(contractMonth));
  const client = { status: 'active', billingType: 'monthly', journeySteps: [] };
  type Rate = { effectiveFrom: string; fixedValue: number; promotionalValue: number; dueDay: number; reason: string | null };
  type MockPayment = {
    id: string; clientId: string; recurringContractId: string; month: string; createdMonth: string;
    description: string; dueDate: Date; deletedAt: Date | null; paid: boolean; forecastStatus: string;
    manuallyValidated: boolean; value: number; fixedValue: number; promotionalValue: number;
  };
  const contract = {
    id: 'contract', clientId: 'client', startedAtMonth: '', contractMonth: null as string | null,
    status: 'active', requiresReview: false, client, rates: [] as Rate[],
  };
  let contractExists = false;
  const payments: MockPayment[] = [];
  const transaction = {
    client: { findUnique: async () => client },
    recurringContract: {
      findUnique: async () => contractExists ? contract : null,
      create: async (args: { data: Partial<typeof contract> }) => {
        contractExists = true;
        return Object.assign(contract, args.data);
      },
      findMany: async () => contractExists ? [{ ...contract, payments: [...payments] }] : [],
    },
    recurringContractRate: {
      upsert: async (args: { create: Rate }) => {
        contract.rates.push(args.create);
        return args.create;
      },
    },
    payment: {
      findFirst: async (args: { where: { id?: string } }) => {
        const payment = payments.find((item) => item.id === args.where.id);
        return payment ? { ...payment, client, recurringContract: contract } : null;
      },
      findUnique: async (args: { where: { recurringContractId_month: { month: string } } }) =>
        payments.find((payment) => payment.month === args.where.recurringContractId_month.month) ?? null,
      findMany: async () => [],
      create: async (args: { data: Omit<MockPayment, 'id' | 'deletedAt'> }) => {
        const payment = { ...args.data, id: args.data.month, deletedAt: null };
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
    const input = { contractMonth, effectiveFrom: firstMonth, fixedValue: 100, promotionalValue: 80, dueDay: 15 };
    await assert.rejects(saveRecurringContract('client', { ...input, contractMonth: '2026-13' }), /mês do contrato/i);
    await saveRecurringContract('client', input);
    assert.equal(contract.contractMonth, contractMonth);
    assert.equal(contract.startedAtMonth, firstMonth);
    assert.deepEqual(payments.map((payment) => payment.month), listCompetences(firstMonth, getForecastEndMonth(contractMonth)));
    assert.equal(payments[0].dueDate.toISOString().slice(0, 10), `${firstMonth}-15`);
    assert.equal(payments[0].createdMonth, contractMonth);
    assert.equal(payments[0].forecastStatus, 'initial');
    assert.equal(payments[1].forecastStatus, 'projection');

    payments.pop();
    await reconcileRecurringContracts();
    assert.equal(payments[payments.length - 1].createdMonth, contractMonth);
    assert.ok(payments.every((payment) => payment.month >= firstMonth));

    await updateRecurringPayment('client', firstMonth, true, `${firstMonth}-15`);
    assert.equal(payments[1].forecastStatus, 'validated');
  } finally {
    Reflect.set(prisma, '$transaction', originalTransaction);
  }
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
  const contract = { id: 'contract', clientId: 'client', startedAtMonth: oldMonth, contractMonth: oldMonth, status: 'active', requiresReview: false, rates: [rate], client };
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
      findFirst: async (args: { where: { id?: string; month?: string; paid?: boolean; OR?: unknown; deletedAt?: unknown } }) => {
        if (args.where.deletedAt && args.where.OR) return null;
        if (args.where.OR && args.where.deletedAt === null) return payments.find((payment) => payment.month >= start) ?? null;
        if (args.where.OR) return null;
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
    assert.equal(contract.contractMonth, oldMonth);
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

test('deleted monthly charges stay excluded through reconciliation and can be recreated explicitly', async () => {
  const month = getCurrentCompetence();
  const months = listCompetences(month, getForecastEndMonth(month));
  const client = { status: 'active', billingType: 'monthly', journeySteps: [] };
  const contract = {
    id: 'contract', clientId: 'client', startedAtMonth: month, status: 'active', requiresReview: false,
    client, rates: [{ effectiveFrom: month, fixedValue: 100, promotionalValue: 80, dueDay: 10, reason: null }],
  };
  type MockPayment = {
    id: string; clientId: string; recurringContractId: string; month: string;
    description: string; dueDate: Date; deletedAt: Date | null; paid: boolean;
    forecastStatus: string; manuallyValidated: boolean; value: number; fixedValue: number; promotionalValue: number;
  };
  const payments: MockPayment[] = months.map((item, index) => ({
    id: item, clientId: 'client', recurringContractId: 'contract', month: item,
    description: 'Mensalidade', dueDate: new Date(`${item}-10T00:00:00Z`),
    deletedAt: null, paid: false, forecastStatus: index === 0 ? 'initial' : 'projection',
    manuallyValidated: false, value: 80, fixedValue: 100, promotionalValue: 80,
  }));
  let rateUpdates = 0;
  const transaction = {
    client: { findUnique: async () => client },
    recurringContract: {
      findUnique: async () => contract,
      findMany: async () => [{ ...contract, payments: [...payments] }],
      update: async (args: { data: Partial<typeof contract> }) => Object.assign(contract, args.data),
    },
    recurringContractRate: { upsert: async () => { rateUpdates += 1; } },
    payment: {
      findFirst: async (args: { where: { id?: string; deletedAt?: unknown } }) => {
        if (!args.where.id) return null;
        const found = payments.find((payment) => payment.id === args.where.id && payment.deletedAt === null);
        return found ? { ...found, client, recurringContract: contract } : null;
      },
      findUnique: async (args: { where: { recurringContractId_month: { month: string } } }) =>
        payments.find((payment) => payment.month === args.where.recurringContractId_month.month) ?? null,
      findMany: async () => [],
      updateMany: async (args: { where: { id: string; deletedAt: unknown }; data: Partial<MockPayment> }) => {
        const payment = payments.find((item) => item.id === args.where.id);
        if (!payment || payment.paid || (args.where.deletedAt === null ? payment.deletedAt !== null : payment.deletedAt === null)) {
          return { count: 0 };
        }
        Object.assign(payment, args.data);
        return { count: 1 };
      },
      update: async (args: { where: { id: string }; data: Partial<MockPayment> }) => {
        const payment = payments.find((item) => item.id === args.where.id);
        assert.ok(payment);
        return Object.assign(payment, args.data);
      },
      create: async () => { throw new Error('Uma mensalidade excluída não deve ser gerada novamente.'); },
    },
  };
  const originalTransaction = Reflect.get(prisma, '$transaction');
  Reflect.set(prisma, '$transaction', async (callback: (tx: typeof transaction) => Promise<unknown>) => callback(transaction));
  try {
    await deleteClientPayment('client', month);
    assert.ok(payments[0].deletedAt);
    await reconcileRecurringContracts();
    await reconcileRecurringContracts();
    assert.equal(payments.length, months.length);
    assert.ok(payments[0].deletedAt);

    const lastForecastMonth = months[months.length - 1];
    const nextMonth = getNextCompetence(lastForecastMonth);
    payments.push({
      ...payments[payments.length - 1],
      id: nextMonth,
      month: nextMonth,
      dueDate: new Date(`${nextMonth}-10T00:00:00Z`),
      deletedAt: null,
    });
    await deleteClientPayment('client', lastForecastMonth);
    await deleteClientPayment('client', nextMonth);
    await reconcileRecurringContracts();
    assert.ok(payments.find((payment) => payment.id === lastForecastMonth)?.deletedAt);
    assert.ok(payments.find((payment) => payment.id === nextMonth)?.deletedAt);
    assert.equal(payments.length, months.length + 1);

    await assert.rejects(updateRecurringPayment('client', month, true), /não encontrada/);
    await assert.rejects(setManualPaymentValidation('client', month, true), /não encontrada/);

    await saveRecurringContract('client', {
      effectiveFrom: month, fixedValue: 150, promotionalValue: 150, dueDay: 15, continuation: true,
    });
    assert.equal(payments[0].deletedAt, null);
    assert.equal(payments[0].value, 150);
    assert.equal(payments[0].dueDate.toISOString().slice(0, 10), `${month}-15`);
    assert.equal(payments[0].forecastStatus, 'validated');
    assert.equal(payments[0].manuallyValidated, true);
    assert.equal(payments[1].value, 80);
    assert.equal(payments[1].forecastStatus, 'projection');
    assert.equal(rateUpdates, 0);
    await reconcileRecurringContracts();
    assert.equal(payments[0].forecastStatus, 'validated');

    await updateRecurringPayment('client', month, true, `${month}-12`);
    assert.equal(payments[1].forecastStatus, 'validated');
    assert.equal(payments[2].forecastStatus, 'projection');
    await assert.rejects(deleteClientPayment('client', month), /pagamentos recebidos/i);
    assert.equal(payments[0].deletedAt, null);
  } finally {
    Reflect.set(prisma, '$transaction', originalTransaction);
  }
});

test('deleted legacy monthly charge without a month is not regenerated and can be restored', async () => {
  const month = getCurrentCompetence();
  const client = { status: 'active', billingType: 'monthly', journeySteps: [] };
  const contract = {
    id: 'contract', clientId: 'client', startedAtMonth: month, status: 'active', requiresReview: false,
    client, rates: [{ effectiveFrom: month, fixedValue: 100, promotionalValue: 80, dueDay: 10, reason: null }],
  };
  const legacy = {
    id: 'legacy', clientId: 'client', recurringContractId: null as string | null, month: null as string | null,
    description: 'Mensalidade', dueDate: new Date(`${month}-10T00:00:00Z`),
    deletedAt: new Date() as Date | null, paid: false, forecastStatus: 'initial',
  };
  const future = listCompetences(getNextCompetence(month), getForecastEndMonth(month)).map((item) => ({
    id: item, month: item, dueDate: new Date(`${item}-10T00:00:00Z`), paid: false,
    deletedAt: null, forecastStatus: 'projection', manuallyValidated: false,
  }));
  const transaction = {
    client: { findUnique: async () => client },
    recurringContract: {
      findUnique: async () => contract,
      findMany: async () => [{ ...contract, payments: [...future, ...(legacy.recurringContractId ? [legacy] : [])] }],
      update: async (args: { data: Partial<typeof contract> }) => Object.assign(contract, args.data),
    },
    payment: {
      findUnique: async (args: { where: { recurringContractId_month: { month: string } } }) => {
        const target = args.where.recurringContractId_month.month;
        if (legacy.recurringContractId && legacy.month === target) return legacy;
        return future.find((payment) => payment.month === target) ?? null;
      },
      findFirst: async (args: { where: { deletedAt?: unknown; recurringContractId?: null } }) =>
        args.where.recurringContractId === null && legacy.recurringContractId === null && legacy.deletedAt ? legacy : null,
      findMany: async () => [],
      updateMany: async (args: { data: Partial<typeof legacy> }) => {
        Object.assign(legacy, args.data);
        return { count: 1 };
      },
      update: async (args: { where: { id: string }; data: { forecastStatus: string } }) => {
        const payment = future.find((item) => item.id === args.where.id);
        assert.ok(payment);
        return Object.assign(payment, args.data);
      },
      create: async () => { throw new Error('Uma mensalidade legada excluída não deve ser recriada.'); },
    },
  };
  const originalTransaction = Reflect.get(prisma, '$transaction');
  Reflect.set(prisma, '$transaction', async (callback: (tx: typeof transaction) => Promise<unknown>) => callback(transaction));
  try {
    await reconcileRecurringContracts();
    assert.ok(legacy.deletedAt);
    await saveRecurringContract('client', {
      effectiveFrom: month, fixedValue: 120, promotionalValue: 120, dueDay: 12, continuation: true,
    });
    assert.equal(legacy.deletedAt, null);
    assert.equal(legacy.month, month);
    assert.equal(legacy.recurringContractId, contract.id);
    assert.equal(legacy.forecastStatus, 'validated');
    assert.equal(future[0].forecastStatus, 'projection');
    await reconcileRecurringContracts();
  } finally {
    Reflect.set(prisma, '$transaction', originalTransaction);
  }
});

test('legacy charges with an empty month are matched by due date when deleting and restoring', async () => {
  const month = getCurrentCompetence();
  const client = { status: 'active', billingType: 'monthly', journeySteps: [] };
  const contract = {
    id: 'contract', clientId: 'client', startedAtMonth: month, status: 'active', requiresReview: false,
    client, rates: [{ effectiveFrom: month, fixedValue: 100, promotionalValue: 80, dueDay: 10, reason: null }],
  };
  const legacy = {
    id: 'legacy', clientId: 'client', recurringContractId: null as string | null, month: '' as string | null,
    description: 'Mensalidade', dueDate: new Date(`${month}-10T00:00:00Z`),
    deletedAt: null as Date | null, paid: false, forecastStatus: 'initial',
  };
  const future = listCompetences(getNextCompetence(month), getForecastEndMonth(month)).map((item) => ({
    id: item, month: item, dueDate: new Date(`${item}-10T00:00:00Z`), paid: false,
    deletedAt: null, forecastStatus: 'projection', manuallyValidated: false,
  }));
  type Clause = {
    month: string | null | { gte: string; lte: string };
    dueDate?: { gte: Date; lt: Date };
  };
  type Where = {
    id?: string | { not: string };
    recurringContractId?: null;
    deletedAt?: null | { not: null };
    OR?: Clause[];
  };
  const transaction = {
    client: { findUnique: async () => client },
    recurringContract: {
      findUnique: async () => contract,
      findMany: async () => [{ ...contract, payments: [...future, ...(legacy.recurringContractId ? [legacy] : [])] }],
      update: async (args: { data: Partial<typeof contract> }) => Object.assign(contract, args.data),
    },
    payment: {
      findUnique: async (args: { where: { recurringContractId_month: { month: string } } }) => {
        const target = args.where.recurringContractId_month.month;
        if (legacy.recurringContractId && legacy.month === target) return legacy;
        return future.find((payment) => payment.month === target) ?? null;
      },
      findFirst: async (args: { where: Where }) => {
        const where = args.where;
        if (typeof where.id === 'string') {
          return where.id === legacy.id && legacy.deletedAt === null ? legacy : null;
        }
        if (where.id && where.id.not === legacy.id) return null;
        if (where.recurringContractId === null && legacy.recurringContractId !== null) return null;
        if (where.deletedAt === null && legacy.deletedAt !== null) return null;
        if (where.deletedAt && legacy.deletedAt === null) return null;
        const matches = where.OR?.some((clause) => {
          const matchesMonth = clause.month !== null && typeof clause.month === 'object'
            ? legacy.month !== null && legacy.month >= clause.month.gte && legacy.month <= clause.month.lte
            : legacy.month === clause.month;
          return matchesMonth && (!clause.dueDate ||
            (legacy.dueDate >= clause.dueDate.gte && legacy.dueDate < clause.dueDate.lt));
        });
        return matches ? legacy : null;
      },
      findMany: async () => [],
      updateMany: async (args: { data: Partial<typeof legacy> }) => {
        Object.assign(legacy, args.data);
        return { count: 1 };
      },
      update: async (args: { where: { id: string }; data: { forecastStatus: string } }) => {
        const payment = future.find((item) => item.id === args.where.id);
        assert.ok(payment);
        return Object.assign(payment, args.data);
      },
      create: async () => { throw new Error('Uma mensalidade excluída foi recriada.'); },
    },
  };
  const originalTransaction = Reflect.get(prisma, '$transaction');
  Reflect.set(prisma, '$transaction', async (callback: (tx: typeof transaction) => Promise<unknown>) => callback(transaction));
  try {
    const input = { effectiveFrom: month, fixedValue: 120, promotionalValue: 120, dueDay: 12, continuation: true };
    await assert.rejects(saveRecurringContract('client', input), /Já existe uma mensalidade/);
    await deleteClientPayment('client', legacy.id);
    await reconcileRecurringContracts();
    await reconcileRecurringContracts();
    assert.ok(legacy.deletedAt);
    await saveRecurringContract('client', input);
    assert.equal(legacy.deletedAt, null);
    assert.equal(legacy.month, month);
    assert.equal(legacy.recurringContractId, contract.id);
    assert.equal(legacy.forecastStatus, 'validated');
    await reconcileRecurringContracts();
  } finally {
    Reflect.set(prisma, '$transaction', originalTransaction);
  }
});

test('client listing excludes deleted monthly charges', async () => {
  const transaction = {
    recurringContract: { findMany: async () => [] },
    payment: { findMany: async () => [] },
  };
  const originalTransaction = Reflect.get(prisma, '$transaction');
  const clientDelegate = prisma.client;
  const originalFindMany = Reflect.get(clientDelegate, 'findMany');
  let filterApplied = false;
  Reflect.set(prisma, '$transaction', async (callback: (tx: typeof transaction) => Promise<unknown>) => callback(transaction));
  Reflect.set(clientDelegate, 'findMany', async (args: { include: { payments: { where: { deletedAt: null } } } }) => {
    filterApplied = args.include.payments.where.deletedAt === null;
    return [];
  });
  try {
    const req = Object.create(request);
    const res = Object.assign(Object.create(response), { json: (body: unknown) => body });
    let failure: unknown;
    await clientController.list(req, res, (error?: unknown) => { failure = error; });
    assert.equal(failure, undefined);
    assert.equal(filterApplied, true);
  } finally {
    Reflect.set(clientDelegate, 'findMany', originalFindMany);
    Reflect.set(prisma, '$transaction', originalTransaction);
  }
});

test('inactivating a client removes only unpaid unvalidated monthly forecasts', async () => {
  const payments = [
    { id: 'paid', clientId: 'client', description: 'Mensalidade', paid: true, forecastStatus: 'projection' },
    { id: 'initial', clientId: 'client', description: 'Mensalidade', paid: false, forecastStatus: 'initial' },
    { id: 'validated', clientId: 'client', description: 'Mensalidade', paid: false, forecastStatus: 'validated', manuallyValidated: true },
    { id: 'projection', clientId: 'client', description: 'Mensalidade', paid: false, forecastStatus: 'projection' },
    { id: 'deleted', clientId: 'client', description: 'Mensalidade', paid: false, forecastStatus: 'projection', deletedAt: new Date() },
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
      deleteMany: async (args: { where: { clientId: string; description: string; paid: boolean; forecastStatus: string; deletedAt?: null } }) => {
        for (let index = payments.length - 1; index >= 0; index -= 1) {
          const payment = payments[index];
          if (payment.clientId === args.where.clientId && payment.description === args.where.description &&
              payment.paid === args.where.paid && payment.forecastStatus === args.where.forecastStatus &&
              (args.where.deletedAt !== null || !payment.deletedAt)) {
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
    assert.deepEqual(payments.map((payment) => payment.id), ['paid', 'initial', 'validated', 'deleted', 'structure']);
  } finally {
    Reflect.set(prisma, '$transaction', originalTransaction);
  }
});
