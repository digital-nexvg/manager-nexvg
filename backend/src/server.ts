import app from './app';
import { env } from './config/env';
import { reconcileRecurringContracts } from './services/recurringBillingService';

async function reconcileBillingSchedule(): Promise<void> {
  try {
    await reconcileRecurringContracts();
  } catch (error) {
    console.error('Falha ao reconciliar contratos recorrentes:', error);
  }
}

void reconcileBillingSchedule();
setInterval(() => {
  void reconcileBillingSchedule();
}, 60 * 60 * 1000);

app.listen(env.port, '0.0.0.0', () => {
  console.log(`Servidor rodando em http://0.0.0.0:${env.port}`);
  console.log(`Acesse em http://localhost:${env.port}`);
});
