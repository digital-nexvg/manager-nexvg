export type ForecastStatus = 'initial' | 'projection' | 'validated';

export type StructureInstallment = {
  clientId: string;
  description: string;
  structureGroupId?: string | null;
  createdMonth: string | null;
  month: string | null;
  dueDate: string | null;
  paymentDate: string | null;
  paid: boolean;
};

export function getNextCompetence(month: string): string {
  const [year, value] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, value, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function getPreviousCompetence(month: string): string {
  const [year, value] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, value - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function listCompetences(start: string, end: string): string[] {
  const competences: string[] = [];
  let current = start;

  while (current <= end) {
    competences.push(current);
    current = getNextCompetence(current);
  }

  return competences;
}

export function getForecastStatus(month: string, startedAtMonth: string, previousMonthPaid: boolean): ForecastStatus {
  if (month === startedAtMonth) {
    return 'initial';
  }

  return previousMonthPaid ? 'validated' : 'projection';
}

export function isUnpayableProjection(
  forecastStatus: string | null,
  paid: boolean,
  paymentMonth: string | null,
  currentMonth: string,
): boolean {
  return forecastStatus === 'projection' && !paid && Boolean(paymentMonth && paymentMonth > currentMonth);
}

export function getNextMonthForecastStatus(previousMonthPaid: boolean): 'validated' | 'projection' {
  return previousMonthPaid ? 'validated' : 'projection';
}

export function getCompletedStructureCompetences(payments: StructureInstallment[]): Set<string> {
  const groups = new Map<string, { clientId: string; installments: StructureInstallment[] }>();

  for (const payment of payments) {
    if (!payment.description.startsWith('Cobrança da estrutura')) {
      continue;
    }

    const key = payment.structureGroupId
      ? `${payment.clientId}::group::${payment.structureGroupId}`
      : `${payment.clientId}::legacy::${payment.createdMonth ?? 'sem-competencia-inicial'}`;
    const group = groups.get(key);
    if (group) {
      group.installments.push(payment);
    } else {
      groups.set(key, { clientId: payment.clientId, installments: [payment] });
    }
  }

  const completedCompetences = new Set<string>();

  for (const { clientId, installments } of groups.values()) {
    if (!installments.length || !installments.every((installment) => installment.paid)) {
      continue;
    }

    const completionMonth = installments.reduce<string | null>((latestMonth, installment) => {
      const month =
        installment.paymentDate?.slice(0, 7) ||
        installment.dueDate?.slice(0, 7) ||
        installment.month ||
        installment.createdMonth;

      return month && (!latestMonth || month > latestMonth) ? month : latestMonth;
    }, null);

    if (completionMonth) {
      completedCompetences.add(`${clientId}::${completionMonth}`);
    }
  }

  return completedCompetences;
}

export function shouldSuspendForMissingPayment(
  startedAtMonth: string,
  previousMonth: string,
  previousMonthPaid: boolean,
  currentMonthPaid = false,
): boolean {
  return previousMonth >= startedAtMonth && !previousMonthPaid && !currentMonthPaid;
}

export function getClientSuspensionReason(
  clientStatus: string,
  isCancelled: boolean,
): 'cancelled' | 'client_inactive' | null {
  if (isCancelled) {
    return 'cancelled';
  }

  return clientStatus === 'active' ? null : 'client_inactive';
}

export function shouldReactivateAfterRecentPayment(
  contractStatus: string,
  suspendedReason: string | null,
  paidMonth: string,
  previousMonth: string,
  currentMonth: string,
): boolean {
  return (
    contractStatus === 'inactive' &&
    suspendedReason === 'nonpayment' &&
    paidMonth >= previousMonth &&
    paidMonth <= currentMonth
  );
}

export function getPaymentValue(
  paid: boolean,
  paymentDate: string | null,
  dueDate: string | null,
  promotionalValue: number | null,
  fixedValue: number | null,
  value: number,
): number {
  if (!paid) {
    return promotionalValue ?? value;
  }

  const isOnTime = Boolean(paymentDate && dueDate && paymentDate <= dueDate);
  return isOnTime ? promotionalValue ?? value : fixedValue ?? value;
}
