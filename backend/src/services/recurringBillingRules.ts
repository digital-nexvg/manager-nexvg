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

export function getForecastEndMonth(month: string): string {
  let end = month;
  for (let index = 0; index < 6; index += 1) {
    end = getNextCompetence(end);
  }
  return end;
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
): boolean {
  return forecastStatus === 'projection' && !paid;
}

export function getNextMonthForecastStatus(previousMonthPaid: boolean): 'validated' | 'projection' {
  return previousMonthPaid ? 'validated' : 'projection';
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
