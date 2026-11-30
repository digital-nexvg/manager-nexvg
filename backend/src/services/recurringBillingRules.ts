export type ForecastStatus = 'initial' | 'projection' | 'validated';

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
