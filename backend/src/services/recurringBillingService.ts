import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import {
  getCompletedStructureCompetences,
  getClientSuspensionReason,
  getForecastStatus,
  getNextMonthForecastStatus,
  getNextCompetence,
  getPaymentValue,
  getPreviousCompetence,
  isUnpayableProjection,
  listCompetences,
  shouldReactivateAfterRecentPayment,
  shouldSuspendForMissingPayment,
} from './recurringBillingRules';

const FORECAST_END_MONTH = '2027-12';
const BUSINESS_TIME_ZONE = 'America/Sao_Paulo';

export type RecurringContractInput = {
  effectiveFrom: string;
  promotionalValue: number;
  fixedValue: number;
  dueDay: number;
  reason?: string;
};

function getMonthKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;

  if (!year || !month) {
    throw new Error('Não foi possível determinar a competência atual.');
  }

  return `${year}-${month}`;
}

export function getCurrentCompetence(): string {
  return getMonthKey();
}

function getTodayDate(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;

  if (!year || !month || !day) {
    throw new Error('Não foi possível determinar a data atual.');
  }

  return `${year}-${month}-${day}`;
}

function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const parsedDate = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === value;
}

function buildDueDate(month: string, dueDay: number): Date {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const day = Math.min(Math.max(dueDay, 1), lastDay);
  return new Date(Date.UTC(year, monthNumber - 1, day));
}

function getPaymentCompetence(payment: { month: string | null; dueDate: Date | null }): string | null {
  return payment.month || (payment.dueDate ? payment.dueDate.toISOString().slice(0, 7) : null);
}

function isClientCancelled(client: { journeySteps: Array<{ stepId: string; done: boolean }> }): boolean {
  return client.journeySteps.some((step) => step.stepId === 'cancelled' && step.done);
}

async function ensureMonthlyPayment(
  transaction: Prisma.TransactionClient,
  input: {
    clientId: string;
    contractId: string;
    month: string;
    createdMonth: string;
    fixedValue: number;
    promotionalValue: number;
    dueDay: number;
    reason: string;
    forecastStatus: 'initial' | 'projection' | 'validated';
  },
) {
  const data = {
    description: 'Mensalidade',
    reason: input.reason || null,
    value: input.promotionalValue,
    fixedValue: input.fixedValue,
    promotionalValue: input.promotionalValue,
    dueDate: buildDueDate(input.month, input.dueDay),
    month: input.month,
    createdMonth: input.createdMonth,
    forecastStatus: input.forecastStatus,
    recurringContractId: input.contractId,
    clientId: input.clientId,
    paid: false,
    status: 'pending',
  };
  const linkedPayment = await transaction.payment.findUnique({
    where: {
      recurringContractId_month: {
        recurringContractId: input.contractId,
        month: input.month,
      },
    },
  });

  if (linkedPayment) {
    if (linkedPayment.paid) {
      return linkedPayment;
    }

    return transaction.payment.update({
      where: { id: linkedPayment.id },
      data: {
        reason: data.reason,
        value: data.value,
        fixedValue: data.fixedValue,
        promotionalValue: data.promotionalValue,
        dueDate: data.dueDate,
        createdMonth: data.createdMonth,
        forecastStatus: data.forecastStatus,
      },
    });
  }
  const legacyPayment = await transaction.payment.findFirst({
    where: {
      clientId: input.clientId,
      description: 'Mensalidade',
      month: input.month,
      recurringContractId: null,
    },
    orderBy: [{ paid: 'desc' }, { createdAt: 'desc' }],
  });

  if (legacyPayment) {
    return transaction.payment.update({
      where: { id: legacyPayment.id },
      data: {
        recurringContractId: input.contractId,
        reason: legacyPayment.reason ?? data.reason,
        fixedValue: legacyPayment.fixedValue ?? data.fixedValue,
        promotionalValue: legacyPayment.promotionalValue ?? data.promotionalValue,
        forecastStatus: input.forecastStatus,
        ...(!legacyPayment.paid
          ? {
              value: data.value,
              dueDate: data.dueDate,
              createdMonth: data.createdMonth,
            }
          : {}),
      },
    });
  }

  return transaction.payment.create({ data });
}

async function reconcileRecurringContractsInTransaction(
  transaction: Prisma.TransactionClient,
  currentMonth: string,
): Promise<void> {
  const previousMonth = getPreviousCompetence(currentMonth);

  const structurePayments = await transaction.payment.findMany({
    where: { description: { startsWith: 'Cobrança da estrutura' } },
    select: {
      clientId: true,
      description: true,
      structureGroupId: true,
      createdMonth: true,
      month: true,
      dueDate: true,
      paymentDate: true,
      paid: true,
    },
  });
  const completedStructureCompetences = getCompletedStructureCompetences(
    structurePayments.map((payment) => ({
      ...payment,
      dueDate: payment.dueDate?.toISOString().slice(0, 10) ?? null,
      paymentDate: payment.paymentDate?.toISOString().slice(0, 10) ?? null,
    })),
  );

  const suspendedForNonpayment = await transaction.recurringContract.findMany({
    where: { status: 'inactive', suspendedReason: 'nonpayment', requiresReview: false },
    include: {
      client: { include: { journeySteps: true } },
      payments: { where: { description: 'Mensalidade' } },
    },
  });

  for (const contract of suspendedForNonpayment) {
    if (isClientCancelled(contract.client)) {
      continue;
    }

    const currentPayment = contract.payments.find((payment) => getPaymentCompetence(payment) === currentMonth);
    const previousPayment = contract.payments.find((payment) => getPaymentCompetence(payment) === previousMonth);

    if (
      currentPayment?.paid ||
      previousPayment?.paid ||
      completedStructureCompetences.has(`${contract.clientId}::${currentMonth}`) ||
      completedStructureCompetences.has(`${contract.clientId}::${previousMonth}`)
    ) {
      await transaction.recurringContract.update({
        where: { id: contract.id },
        data: { status: 'active', suspendedReason: null },
      });
      await transaction.client.update({
        where: { id: contract.clientId },
        data: { status: 'active' },
      });
    }
  }

  const contracts = await transaction.recurringContract.findMany({
    where: { status: 'active', requiresReview: false },
    include: {
      client: { include: { journeySteps: true } },
      payments: {
        where: { description: 'Mensalidade' },
        orderBy: { month: 'asc' },
      },
    },
  });

  for (const contract of contracts) {
    const suspensionReason = getClientSuspensionReason(
      contract.client.status,
      isClientCancelled(contract.client),
    );

    if (suspensionReason) {
      await transaction.recurringContract.update({
        where: { id: contract.id },
        data: {
          status: 'inactive',
          suspendedReason: suspensionReason,
        },
      });
      await transaction.payment.updateMany({
        where: {
          recurringContractId: contract.id,
          month: { gt: currentMonth },
          paid: false,
        },
        data: { forecastStatus: 'projection' },
      });
      continue;
    }

    const paymentByMonth = new Map(
      contract.payments.flatMap((payment) => {
        const month = getPaymentCompetence(payment);
        return month ? [[month, payment] as const] : [];
      }),
    );
    const previousPayment = previousMonth >= contract.startedAtMonth ? paymentByMonth.get(previousMonth) : null;
    const currentPayment = paymentByMonth.get(currentMonth);
    const previousMonthAuthorized =
      Boolean(previousPayment?.paid) ||
      completedStructureCompetences.has(`${contract.clientId}::${previousMonth}`);
    const currentMonthAuthorized =
      Boolean(currentPayment?.paid) ||
      completedStructureCompetences.has(`${contract.clientId}::${currentMonth}`);

    if (
      shouldSuspendForMissingPayment(
        contract.startedAtMonth,
        previousMonth,
        previousMonthAuthorized,
        currentMonthAuthorized,
      )
    ) {
      await transaction.recurringContract.update({
        where: { id: contract.id },
        data: { status: 'inactive', suspendedReason: 'nonpayment' },
      });
      await transaction.client.update({
        where: { id: contract.clientId },
        data: { status: 'inactive' },
      });
      await transaction.payment.updateMany({
        where: {
          recurringContractId: contract.id,
          month: { gte: currentMonth },
          paid: false,
        },
        data: { forecastStatus: 'projection' },
      });
      continue;
    }

    for (const monthlyPayment of contract.payments) {
      const month = getPaymentCompetence(monthlyPayment);
      if (!month) {
        continue;
      }

      const nextMonth = getNextCompetence(month);
      if (nextMonth > FORECAST_END_MONTH) {
        continue;
      }

      const nextPayment = paymentByMonth.get(nextMonth);

      if (nextPayment && !nextPayment.paid) {
        const forecastStatus = getNextMonthForecastStatus(
          monthlyPayment.paid || completedStructureCompetences.has(`${contract.clientId}::${month}`),
        );
        if (nextPayment.forecastStatus !== forecastStatus) {
          await transaction.payment.update({
            where: { id: nextPayment.id },
            data: { forecastStatus },
          });
        }
      }
    }
  }

  const legacyMonthlyPayments = await transaction.payment.findMany({
    where: { recurringContractId: null, description: 'Mensalidade' },
    include: { client: { include: { journeySteps: true } } },
    orderBy: { month: 'asc' },
  });
  const legacyPaymentsByClientMonth = new Map<string, (typeof legacyMonthlyPayments)[number][]>();
  for (const payment of legacyMonthlyPayments) {
    const month = getPaymentCompetence(payment);
    if (!month) {
      continue;
    }

    const key = `${payment.clientId}::${month}`;
    legacyPaymentsByClientMonth.set(key, [...(legacyPaymentsByClientMonth.get(key) ?? []), payment]);
  }

  for (const paymentsForMonth of legacyPaymentsByClientMonth.values()) {
    const monthlyPayment = paymentsForMonth[0];
    if (monthlyPayment.client.status !== 'active' || isClientCancelled(monthlyPayment.client)) {
      continue;
    }

    const month = getPaymentCompetence(monthlyPayment);
    if (!month) {
      continue;
    }

    const nextMonth = getNextCompetence(month);
    if (nextMonth > FORECAST_END_MONTH) {
      continue;
    }

    const nextPayments = legacyPaymentsByClientMonth.get(`${monthlyPayment.clientId}::${nextMonth}`) ?? [];
    const nextPayment = nextPayments.find((payment) => !payment.paid);

    if (nextPayment) {
      const forecastStatus = getNextMonthForecastStatus(
        paymentsForMonth.some((payment) => payment.paid) ||
          completedStructureCompetences.has(`${monthlyPayment.clientId}::${month}`),
      );
      if (nextPayment.forecastStatus !== forecastStatus) {
        await transaction.payment.update({
          where: { id: nextPayment.id },
          data: { forecastStatus },
        });
      }
    }
  }
}

export async function reconcileRecurringContracts(): Promise<void> {
  const currentMonth = getMonthKey();
  await prisma.$transaction((transaction) =>
    reconcileRecurringContractsInTransaction(transaction, currentMonth),
  );
}

export async function saveRecurringContract(clientId: string, input: RecurringContractInput) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.effectiveFrom)) {
    throw new Error('A competência deve estar no formato AAAA-MM.');
  }

  if (input.effectiveFrom < getMonthKey()) {
    throw new Error('A competência inicial não pode estar no passado.');
  }

  if (input.effectiveFrom > FORECAST_END_MONTH) {
    throw new Error(`A competência inicial não pode ser posterior a ${FORECAST_END_MONTH}.`);
  }

  if (
    !Number.isFinite(input.fixedValue) ||
    input.fixedValue < 0 ||
    !Number.isFinite(input.promotionalValue) ||
    input.promotionalValue < 0 ||
    !Number.isInteger(input.dueDay) ||
    input.dueDay < 1 ||
    input.dueDay > 31
  ) {
    throw new Error('Informe valores e vencimento válidos para o contrato.');
  }

  return prisma.$transaction(async (transaction) => {
    const client = await transaction.client.findUnique({
      where: { id: clientId },
      include: { journeySteps: true },
    });

    if (!client) {
      throw new Error('Cliente não encontrado.');
    }

    if (client.status !== 'active' || isClientCancelled(client)) {
      throw new Error('Não é possível gerar mensalidades para um cliente inativo ou cancelado.');
    }

    const existing = await transaction.recurringContract.findUnique({
      where: { clientId },
      include: { rates: true },
    });
    if (existing?.requiresReview) {
      await transaction.recurringContractRate.deleteMany({
        where: { recurringContractId: existing.id },
      });
    }

    const contract = existing
      ? await transaction.recurringContract.update({
          where: { id: existing.id },
          data: {
            startedAtMonth: existing.requiresReview ? input.effectiveFrom : existing.startedAtMonth,
            status: 'active',
            requiresReview: false,
            suspendedReason: null,
          },
        })
      : await transaction.recurringContract.create({
          data: {
            clientId,
            startedAtMonth: input.effectiveFrom,
            status: 'active',
            requiresReview: false,
          },
        });

    const rate = await transaction.recurringContractRate.upsert({
      where: {
        recurringContractId_effectiveFrom: {
          recurringContractId: contract.id,
          effectiveFrom: input.effectiveFrom,
        },
      },
      create: {
        recurringContractId: contract.id,
        effectiveFrom: input.effectiveFrom,
        fixedValue: input.fixedValue,
        promotionalValue: input.promotionalValue,
        dueDay: input.dueDay,
        reason: input.reason?.trim() || null,
      },
      update: {
        fixedValue: input.fixedValue,
        promotionalValue: input.promotionalValue,
        dueDay: input.dueDay,
        reason: input.reason?.trim() || null,
      },
    });
    const rates = existing?.requiresReview
      ? []
      : existing?.rates.filter((item) => item.effectiveFrom !== input.effectiveFrom) ?? [];
    rates.push(rate);

    for (const month of listCompetences(input.effectiveFrom, FORECAST_END_MONTH)) {
      const monthlyRate = rates
        .filter((item) => item.effectiveFrom <= month)
        .sort((first, second) => second.effectiveFrom.localeCompare(first.effectiveFrom))[0];

      if (!monthlyRate) {
        continue;
      }

      const previousMonth = getPreviousCompetence(month);
      const previousPayment =
        month === contract.startedAtMonth
          ? null
          : await transaction.payment.findUnique({
              where: {
                recurringContractId_month: {
                  recurringContractId: contract.id,
                  month: previousMonth,
                },
              },
            });

      await ensureMonthlyPayment(transaction, {
        clientId,
        contractId: contract.id,
        month,
        createdMonth: input.effectiveFrom,
        fixedValue: Number(monthlyRate.fixedValue),
        promotionalValue: Number(monthlyRate.promotionalValue),
        dueDay: monthlyRate.dueDay,
        reason: monthlyRate.reason ?? '',
        forecastStatus: getForecastStatus(month, contract.startedAtMonth, Boolean(previousPayment?.paid)),
      });
    }

    return contract;
  });
}

export async function updateRecurringPayment(
  clientId: string,
  paymentId: string,
  paid: boolean,
  paymentDate?: string,
) {
  const currentMonth = getMonthKey();
  const previousMonth = getPreviousCompetence(currentMonth);

  return prisma.$transaction(async (transaction) => {
    const payment = await transaction.payment.findFirst({
      where: { id: paymentId, clientId },
      include: {
        client: { include: { journeySteps: true } },
        recurringContract: {
          include: { client: { include: { journeySteps: true } } },
        },
      },
    });

    if (!payment) {
      throw new Error('Cobrança não encontrada.');
    }

    const paymentMonth = payment.month || (payment.dueDate ? payment.dueDate.toISOString().slice(0, 7) : null);

    if (isUnpayableProjection(payment.forecastStatus, payment.paid, paymentMonth, currentMonth)) {
      throw new Error('Uma projeção futura não validada não pode ser registrada como pagamento.');
    }

    const normalizedPaymentDate = paid ? paymentDate || getTodayDate() : null;
    if (normalizedPaymentDate && !isValidDateOnly(normalizedPaymentDate)) {
      throw new Error('Informe uma data válida no formato AAAA-MM-DD.');
    }
    const dueDate = payment.dueDate ? payment.dueDate.toISOString().slice(0, 10) : null;
    const value = getPaymentValue(
      paid,
      normalizedPaymentDate,
      dueDate,
      payment.promotionalValue === null ? null : Number(payment.promotionalValue),
      payment.fixedValue === null ? null : Number(payment.fixedValue),
      Number(payment.value),
    );
    const updated = await transaction.payment.update({
      where: { id: payment.id },
      data: {
        paid,
        status: paid ? 'paid' : 'pending',
        paymentDate: normalizedPaymentDate ? new Date(`${normalizedPaymentDate}T00:00:00.000Z`) : null,
        value,
      },
    });

    const contract = payment.recurringContract;

    if (!paymentMonth || payment.description !== 'Mensalidade') {
      if (payment.description.startsWith('Cobrança da estrutura')) {
        await reconcileRecurringContractsInTransaction(transaction, currentMonth);
      }
      return updated;
    }

    const nextMonth = getNextCompetence(paymentMonth);
    const canReactivate = Boolean(
      paid &&
        contract &&
        shouldReactivateAfterRecentPayment(
          contract.status,
          contract.suspendedReason,
          paymentMonth,
          previousMonth,
          currentMonth,
        ),
    );

    let contractIsActive = Boolean(
      payment.client.status === 'active' && !isClientCancelled(payment.client) && (!contract || contract.status === 'active'),
    );

    if (canReactivate) {
      if (contract && !isClientCancelled(payment.client)) {
        await transaction.recurringContract.update({
          where: { id: contract.id },
          data: { status: 'active', suspendedReason: null },
        });
        await transaction.client.update({
          where: { id: clientId },
          data: { status: 'active' },
        });
        contractIsActive = true;
      }
    }

    if (nextMonth <= FORECAST_END_MONTH && (contractIsActive || !paid)) {
      const nextPayment = contract
        ? await transaction.payment.findUnique({
            where: {
              recurringContractId_month: {
                recurringContractId: contract.id,
                month: nextMonth,
              },
            },
          })
        : await transaction.payment.findFirst({
            where: {
              clientId,
              description: 'Mensalidade',
              month: nextMonth,
              recurringContractId: null,
            },
            orderBy: [{ paid: 'desc' }, { createdAt: 'asc' }],
          });

      if (nextPayment && !nextPayment.paid) {
        await transaction.payment.update({
          where: { id: nextPayment.id },
          data: {
            forecastStatus: getNextMonthForecastStatus(paid && contractIsActive),
          },
        });
      }
    }

    await reconcileRecurringContractsInTransaction(transaction, currentMonth);
    return updated;
  });
}
