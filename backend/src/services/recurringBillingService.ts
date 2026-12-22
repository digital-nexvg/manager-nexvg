import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import {
  getClientSuspensionReason,
  getForecastEndMonth,
  getForecastStatus,
  getNextMonthForecastStatus,
  getNextCompetence,
  getPaymentValue,
  getPreviousCompetence,
  isUnpayableProjection,
  listCompetences,
} from './recurringBillingRules';

const BUSINESS_TIME_ZONE = 'America/Sao_Paulo';

export type RecurringContractInput = {
  effectiveFrom: string;
  contractMonth?: string;
  promotionalValue: number;
  fixedValue: number;
  dueDay: number;
  reason?: string;
  continuation?: boolean;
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

function getPaymentCompetenceFilter(startMonth: string, endMonth = startMonth): Prisma.PaymentWhereInput {
  const dueDate = {
    gte: buildDueDate(startMonth, 1),
    lt: buildDueDate(getNextCompetence(endMonth), 1),
  };
  return {
    OR: [
      { month: { gte: startMonth, lte: endMonth } },
      { month: null, dueDate },
      { month: '', dueDate },
    ],
  };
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
    manuallyValidated?: boolean;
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
    manuallyValidated: input.manuallyValidated ?? false,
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
    if (linkedPayment.paid || linkedPayment.deletedAt) {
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
        forecastStatus: linkedPayment.manuallyValidated ? 'validated' : data.forecastStatus,
      },
    });
  }
  const legacyPayment = await transaction.payment.findFirst({
    where: {
      clientId: input.clientId,
      description: 'Mensalidade',
      recurringContractId: null,
      ...getPaymentCompetenceFilter(input.month),
    },
    orderBy: [{ paid: 'desc' }, { createdAt: 'desc' }],
  });

  if (legacyPayment) {
    if (legacyPayment.deletedAt) {
      return legacyPayment;
    }
    return transaction.payment.update({
      where: { id: legacyPayment.id },
      data: {
        recurringContractId: input.contractId,
        reason: legacyPayment.reason ?? data.reason,
        fixedValue: legacyPayment.fixedValue ?? data.fixedValue,
        promotionalValue: legacyPayment.promotionalValue ?? data.promotionalValue,
        forecastStatus: legacyPayment.manuallyValidated ? 'validated' : input.forecastStatus,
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
  clientId?: string,
): Promise<void> {
  const contracts = await transaction.recurringContract.findMany({
    where: { status: 'active', requiresReview: false, ...(clientId ? { clientId } : {}) },
    include: {
      client: { include: { journeySteps: true } },
      payments: {
        where: { description: 'Mensalidade' },
        orderBy: { month: 'asc' },
      },
      rates: { orderBy: { effectiveFrom: 'asc' } },
    },
  });

  for (const contract of contracts) {
    const suspensionReason = getClientSuspensionReason(
      contract.client.status,
      isClientCancelled(contract.client),
    );

    if (suspensionReason || contract.client.billingType === 'hybrid') {
      await transaction.recurringContract.update({
        where: { id: contract.id },
        data: {
          status: 'inactive',
          suspendedReason: suspensionReason ?? 'client_inactive',
        },
      });
      await transaction.payment.deleteMany({
        where: {
          recurringContractId: contract.id,
          paid: false,
          forecastStatus: 'projection',
          deletedAt: null,
        },
      });
      continue;
    }

    const paymentByMonth = new Map(
      contract.payments.flatMap((payment) => {
        const month = getPaymentCompetence(payment);
        return month ? [[month, payment] as const] : [];
      }),
    );
    for (const monthlyPayment of contract.payments) {
      const month = getPaymentCompetence(monthlyPayment);
      if (!month || monthlyPayment.paid || monthlyPayment.deletedAt) {
        continue;
      }
      const forecastStatus = monthlyPayment.manuallyValidated ? 'validated' : getForecastStatus(
        month,
        contract.startedAtMonth,
        Boolean(paymentByMonth.get(getPreviousCompetence(month))?.paid),
      );
      if (monthlyPayment.forecastStatus !== forecastStatus) {
        await transaction.payment.update({
          where: { id: monthlyPayment.id },
          data: { forecastStatus },
        });
      }
    }

    const start = currentMonth > contract.startedAtMonth ? currentMonth : contract.startedAtMonth;
    for (const month of listCompetences(start, getForecastEndMonth(currentMonth))) {
      if (paymentByMonth.has(month)) {
        continue;
      }
      const applicableRates = contract.rates.filter((item) => item.effectiveFrom <= month);
      const rate = applicableRates[applicableRates.length - 1];
      if (!rate) {
        continue;
      }
      await ensureMonthlyPayment(transaction, {
        clientId: contract.clientId,
        contractId: contract.id,
        month,
        createdMonth: contract.contractMonth ?? contract.startedAtMonth,
        fixedValue: Number(rate.fixedValue),
        promotionalValue: Number(rate.promotionalValue),
        dueDay: rate.dueDay,
        reason: rate.reason ?? '',
        forecastStatus: getForecastStatus(month, contract.startedAtMonth, Boolean(paymentByMonth.get(getPreviousCompetence(month))?.paid)),
      });
    }
  }

  const legacyMonthlyPayments = await transaction.payment.findMany({
    where: { recurringContractId: null, description: 'Mensalidade', deletedAt: null, ...(clientId ? { clientId } : {}) },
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
    if (monthlyPayment.client.status !== 'active' || monthlyPayment.client.billingType === 'hybrid' || isClientCancelled(monthlyPayment.client)) {
      continue;
    }

    const month = getPaymentCompetence(monthlyPayment);
    if (!month) {
      continue;
    }

    const nextMonth = getNextCompetence(month);
    const nextPayments = legacyPaymentsByClientMonth.get(`${monthlyPayment.clientId}::${nextMonth}`) ?? [];
    const nextPayment = nextPayments.find((payment) => !payment.paid && !payment.manuallyValidated);

    if (nextPayment) {
      const forecastStatus = getNextMonthForecastStatus(paymentsForMonth.some((payment) => payment.paid));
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

export async function deleteClientPayment(clientId: string, paymentId: string): Promise<void> {
  await prisma.$transaction(async (transaction) => {
    const payment = await transaction.payment.findFirst({
      where: { id: paymentId, clientId, deletedAt: null },
    });
    if (!payment) {
      throw new Error('Cobrança não encontrada.');
    }
    if (payment.paid) {
      throw new Error('Pagamentos recebidos não podem ser excluídos; atualize o status para corrigir o registro.');
    }
    const where = { id: payment.id, clientId, paid: false, deletedAt: null };
    const deleted = payment.description === 'Mensalidade'
      ? await transaction.payment.updateMany({ where, data: { deletedAt: new Date() } })
      : await transaction.payment.deleteMany({ where });
    if (!deleted.count) {
      throw new Error('A cobrança foi alterada. Atualize a página e tente novamente.');
    }
  });
}

export async function setManualPaymentValidation(clientId: string, paymentId: string, validate: boolean) {
  return prisma.$transaction(async (transaction) => {
    const payment = await transaction.payment.findFirst({
      where: { id: paymentId, clientId, deletedAt: null },
      include: { recurringContract: true },
    });
    if (!payment || payment.description !== 'Mensalidade') {
      throw new Error('Mensalidade não encontrada.');
    }
    if (payment.paid) {
      throw new Error('Não é possível alterar a validação de uma mensalidade paga.');
    }
    if (validate && payment.forecastStatus !== 'projection') {
      throw new Error('Somente mensalidades não validadas podem ser liberadas manualmente.');
    }
    if (!validate && !payment.manuallyValidated) {
      throw new Error('Esta mensalidade não possui validação manual.');
    }

    let forecastStatus: 'initial' | 'projection' | 'validated' = 'validated';
    if (!validate) {
      const month = getPaymentCompetence(payment);
      if (!month) {
        throw new Error('A mensalidade não possui uma competência válida.');
      }
      const previousMonth = getPreviousCompetence(month);
      const previousPayment = await transaction.payment.findFirst({
        where: {
          clientId,
          description: 'Mensalidade',
          month: previousMonth,
          paid: true,
          deletedAt: null,
          recurringContractId: payment.recurringContractId,
        },
      });
      forecastStatus = payment.recurringContract
        ? getForecastStatus(month, payment.recurringContract.startedAtMonth, Boolean(previousPayment))
        : getNextMonthForecastStatus(Boolean(previousPayment));
    }

    const updated = await transaction.payment.updateMany({
      where: {
        id: payment.id,
        clientId,
        paid: false,
        deletedAt: null,
        manuallyValidated: payment.manuallyValidated,
        forecastStatus: payment.forecastStatus,
      },
      data: { manuallyValidated: validate, forecastStatus },
    });
    if (!updated.count) {
      throw new Error('A mensalidade foi alterada. Atualize a página e tente novamente.');
    }
    return payment.id;
  });
}

export async function saveRecurringContract(clientId: string, input: RecurringContractInput) {
  if (input.continuation !== undefined && typeof input.continuation !== 'boolean') {
    throw new Error('Opção de continuidade inválida.');
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.effectiveFrom)) {
    throw new Error('A competência deve estar no formato AAAA-MM.');
  }
  if (input.contractMonth !== undefined &&
      (typeof input.contractMonth !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.contractMonth))) {
    throw new Error('O mês do contrato deve estar no formato AAAA-MM.');
  }

  if (!input.continuation && input.effectiveFrom < getMonthKey()) {
    throw new Error('A competência inicial não pode estar no passado.');
  }

  const forecastEndMonth = getForecastEndMonth(getMonthKey());
  if (input.effectiveFrom > forecastEndMonth) {
    throw new Error(`A competência inicial não pode ser posterior a ${forecastEndMonth}.`);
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
    if (client.billingType === 'hybrid') {
      throw new Error('Clientes híbridos não possuem mensalidade.');
    }

    const existing = await transaction.recurringContract.findUnique({
      where: { clientId },
      include: { rates: true },
    });
    const linkedPayment = existing
      ? await transaction.payment.findUnique({
          where: { recurringContractId_month: { recurringContractId: existing.id, month: input.effectiveFrom } },
        })
      : null;
    const deletedPayment = linkedPayment ? (linkedPayment.deletedAt ? linkedPayment : null) : await transaction.payment.findFirst({
      where: {
        clientId,
        description: 'Mensalidade',
        recurringContractId: null,
        deletedAt: { not: null },
        ...getPaymentCompetenceFilter(input.effectiveFrom),
      },
    });

    if (deletedPayment) {
      const activePayment = await transaction.payment.findFirst({
        where: {
          clientId,
          description: 'Mensalidade',
          deletedAt: null,
          id: { not: deletedPayment.id },
          ...getPaymentCompetenceFilter(input.effectiveFrom),
        },
      });
      if (activePayment) {
        throw new Error('Já existe uma mensalidade para este mês.');
      }
      const contract = existing
        ? await transaction.recurringContract.update({
            where: { id: existing.id },
            data: {
              status: 'active',
              requiresReview: false,
              suspendedReason: null,
              startedAtMonth: input.effectiveFrom < existing.startedAtMonth ? input.effectiveFrom : existing.startedAtMonth,
              ...(!input.continuation && input.contractMonth ? { contractMonth: input.contractMonth } : {}),
            },
          })
        : await transaction.recurringContract.create({
            data: {
              clientId, startedAtMonth: input.effectiveFrom,
              contractMonth: input.contractMonth ?? input.effectiveFrom, status: 'active', requiresReview: false,
            },
          });
      if (!existing || existing.requiresReview) {
        await transaction.recurringContractRate.upsert({
          where: { recurringContractId_effectiveFrom: { recurringContractId: contract.id, effectiveFrom: input.effectiveFrom } },
          create: {
            recurringContractId: contract.id, effectiveFrom: input.effectiveFrom,
            fixedValue: input.fixedValue, promotionalValue: input.promotionalValue, dueDay: input.dueDay,
            reason: input.reason?.trim() || null,
          },
          update: {
            fixedValue: input.fixedValue, promotionalValue: input.promotionalValue,
            dueDay: input.dueDay, reason: input.reason?.trim() || null,
          },
        });
      }
      const previousPayment = await transaction.payment.findUnique({
        where: {
          recurringContractId_month: {
            recurringContractId: contract.id,
            month: getPreviousCompetence(input.effectiveFrom),
          },
        },
      });
      const restored = await transaction.payment.updateMany({
        where: { id: deletedPayment.id, clientId, paid: false, deletedAt: { not: null } },
        data: {
          deletedAt: null,
          recurringContractId: contract.id,
          month: input.effectiveFrom,
          createdMonth: input.continuation ? input.effectiveFrom : input.contractMonth ?? contract.contractMonth ?? input.effectiveFrom,
          reason: input.reason?.trim() || null,
          value: input.promotionalValue,
          fixedValue: input.fixedValue,
          promotionalValue: input.promotionalValue,
          dueDate: buildDueDate(input.effectiveFrom, input.dueDay),
          forecastStatus: input.continuation
            ? 'validated'
            : getForecastStatus(input.effectiveFrom, contract.startedAtMonth, Boolean(previousPayment?.paid && !previousPayment.deletedAt)),
          manuallyValidated: Boolean(input.continuation),
          status: 'pending',
          paymentDate: null,
        },
      });
      if (!restored.count) {
        throw new Error('A mensalidade foi alterada. Atualize a página e tente novamente.');
      }
      return contract;
    }

    if (input.continuation) {
      const overlappingPayment = await transaction.payment.findFirst({
        where: {
          clientId,
          description: 'Mensalidade',
          deletedAt: null,
          ...getPaymentCompetenceFilter(input.effectiveFrom, forecastEndMonth),
        },
      });
      if (overlappingPayment) {
        throw new Error('Já existe uma mensalidade no período selecionado. Escolha um mês sem cobranças existentes.');
      }
    }

    if (existing?.requiresReview && !input.continuation) {
      await transaction.recurringContractRate.deleteMany({
        where: { recurringContractId: existing.id },
      });
    }

    const contract = existing
      ? await transaction.recurringContract.update({
          where: { id: existing.id },
          data: {
            startedAtMonth: (existing.requiresReview && !input.continuation) ||
              (input.continuation && input.effectiveFrom < existing.startedAtMonth)
              ? input.effectiveFrom
              : existing.startedAtMonth,
            status: 'active',
            requiresReview: false,
            suspendedReason: null,
            ...(!input.continuation && input.contractMonth ? { contractMonth: input.contractMonth } : {}),
          },
        })
      : await transaction.recurringContract.create({
          data: {
            clientId,
            startedAtMonth: input.effectiveFrom,
            contractMonth: input.contractMonth ?? input.effectiveFrom,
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
    const rates = existing?.requiresReview && !input.continuation
      ? []
      : existing?.rates.filter((item) => item.effectiveFrom !== input.effectiveFrom) ?? [];
    rates.push(rate);

    for (const month of listCompetences(input.effectiveFrom, forecastEndMonth)) {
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
        createdMonth: input.continuation ? input.effectiveFrom : input.contractMonth ?? contract.contractMonth ?? input.effectiveFrom,
        fixedValue: Number(monthlyRate.fixedValue),
        promotionalValue: Number(monthlyRate.promotionalValue),
        dueDay: monthlyRate.dueDay,
        reason: monthlyRate.reason ?? '',
        forecastStatus: input.continuation && month === input.effectiveFrom
          ? 'validated'
          : getForecastStatus(month, contract.startedAtMonth, Boolean(previousPayment?.paid)),
        manuallyValidated: Boolean(input.continuation && month === input.effectiveFrom),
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

  return prisma.$transaction(async (transaction) => {
    const payment = await transaction.payment.findFirst({
      where: { id: paymentId, clientId, deletedAt: null },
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

    if (paid && isUnpayableProjection(payment.forecastStatus, payment.paid)) {
      throw new Error('Uma mensalidade não validada não pode ser registrada como pagamento.');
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
      where: { id: payment.id, deletedAt: null },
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
        await reconcileRecurringContractsInTransaction(transaction, currentMonth, clientId);
      }
      return updated;
    }

    const nextMonth = getNextCompetence(paymentMonth);
    const contractIsActive = Boolean(
      payment.client.status === 'active' && payment.client.billingType === 'monthly' &&
        !isClientCancelled(payment.client) && (!contract || contract.status === 'active'),
    );
    if (contractIsActive || !paid) {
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
              deletedAt: null,
            },
            orderBy: [{ paid: 'desc' }, { createdAt: 'asc' }],
          });

      if (nextPayment && !nextPayment.deletedAt && !nextPayment.paid && !nextPayment.manuallyValidated) {
        await transaction.payment.update({
          where: { id: nextPayment.id },
          data: {
            forecastStatus: getNextMonthForecastStatus(paid && contractIsActive),
          },
        });
      }
    }

    await reconcileRecurringContractsInTransaction(transaction, currentMonth, clientId);
    return updated;
  });
}
