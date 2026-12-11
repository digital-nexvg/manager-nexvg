import { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma';
import {
  reconcileRecurringContracts,
  saveRecurringContract,
  setManualPaymentValidation,
  updateRecurringPayment,
} from '../services/recurringBillingService';

const REMOVED_STEP_PREFIX = '__removed__';

function createRemovedStepMarker(stepId: string) {
  return {
    stepId: `${REMOVED_STEP_PREFIX}${stepId}`,
    label: `Removed ${stepId}`,
    done: true,
    doneAt: null,
    dueAt: null,
  };
}

function normalizeJourneyPayload(journey: any) {
  const steps = Array.isArray(journey?.steps) ? journey.steps : [];
  const removedStepIds = Array.isArray(journey?.removedStepIds) ? journey.removedStepIds : [];

  const normalizedSteps = steps.map((step: any) => ({
    stepId: step.id || step.stepId,
    label: step.label,
    done: Boolean(step.done),
    doneAt: step.doneAt ? new Date(step.doneAt) : null,
    dueAt: step.dueDate ? new Date(step.dueDate) : null,
  }));

  const removedMarkers = removedStepIds
    .filter((stepId: unknown) => typeof stepId === 'string' && stepId.trim())
    .map((stepId: string) => createRemovedStepMarker(stepId));

  return {
    notes: journey?.notes || '',
    steps: [...normalizedSteps, ...removedMarkers],
  };
}

function parseJourneyFromDb(client: any) {
  const removedStepIds = client.journeySteps
    .filter((step: any) => step.stepId.startsWith(REMOVED_STEP_PREFIX))
    .map((step: any) => step.stepId.slice(REMOVED_STEP_PREFIX.length));

  const steps = client.journeySteps
    .filter((step: any) => !step.stepId.startsWith(REMOVED_STEP_PREFIX))
    .map((step: any) => ({
      id: step.stepId,
      label: step.label,
      done: step.done,
      doneAt: step.doneAt?.toISOString(),
      dueDate: step.dueAt ? step.dueAt.toISOString().slice(0, 10) : '',
    }));

  return {
    notes: client.journeyNotes?.notes || '',
    removedStepIds,
    steps,
  };
}

export const clientController = {
  list: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      await reconcileRecurringContracts();
      const clients = await prisma.client.findMany({
        include: {
          payments: true,
          recurringContract: { include: { rates: { orderBy: { effectiveFrom: 'asc' } } } },
          journeySteps: true,
          journeyNotes: true,
        },
        orderBy: { createdAt: 'desc' },
      });

      const normalized = clients.map((client) => ({
        id: client.id,
        companyName: client.companyName,
        createdAt: client.createdAt.toISOString(),
        responsible: client.responsible,
        whatsapp: client.whatsapp,
        email: client.email,
        address: client.address,
        observations: client.observations,
        segment: client.segment,
        status: client.status as 'active' | 'inactive' | 'waiting-entry',
        billingType: client.billingType,
        customStatus: client.customStatus,
        payments: client.payments.map((payment) => ({
          id: payment.id,
          description: payment.description,
          reason: payment.reason,
          value: Number(payment.value),
          dueDate: payment.dueDate ? payment.dueDate.toISOString().slice(0, 10) : '',
          paymentDate: payment.paymentDate ? payment.paymentDate.toISOString().slice(0, 10) : '',
          month: payment.month,
          createdMonth: payment.createdMonth,
          structureGroupId: payment.structureGroupId,
          paid: payment.paid,
          status: payment.status || (payment.paid ? 'paid' : 'pending'),
          recurringContractId: payment.recurringContractId,
          forecastStatus: payment.forecastStatus,
          manuallyValidated: payment.manuallyValidated,
          promotionalValue: payment.promotionalValue === null ? undefined : Number(payment.promotionalValue),
          fixedValue: payment.fixedValue === null ? undefined : Number(payment.fixedValue),
        })),
        recurringContract: client.recurringContract
          ? {
              ...client.recurringContract,
              rates: client.recurringContract.rates.map((rate) => ({
                ...rate,
                fixedValue: Number(rate.fixedValue),
                promotionalValue: Number(rate.promotionalValue),
              })),
            }
          : undefined,
        journey: parseJourneyFromDb(client),
      }));

      return res.json(normalized);
    } catch (error) {
      next(error);
    }
  },

  create: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { companyName, responsible, whatsapp, email, address, observations, segment, status, billingType, customStatus, payments = [], journey } = req.body;
      if (billingType !== undefined && billingType !== 'monthly' && billingType !== 'hybrid') {
        throw new Error('Informe um tipo de cliente válido.');
      }
      const normalizedJourney = normalizeJourneyPayload(journey);

      const client = await prisma.client.create({
        data: {
          companyName,
          responsible,
          whatsapp,
          email,
          address,
          observations,
          segment,
          status: status || 'active',
          billingType: billingType ?? 'monthly',
          customStatus,
          payments: {
            create: payments.map((payment: any) => ({
              description: payment.description,
              reason: payment.reason || null,
              value: payment.value,
              promotionalValue: payment.promotionalValue ?? null,
              fixedValue: payment.fixedValue ?? null,
              recurringContractId: payment.recurringContractId ?? null,
              forecastStatus: payment.forecastStatus ?? null,
              dueDate: payment.dueDate ? new Date(payment.dueDate) : null,
              month: payment.month,
              createdMonth: payment.createdMonth,
              structureGroupId: payment.structureGroupId ?? null,
              paymentDate: payment.paymentDate ? new Date(payment.paymentDate) : null,
              paid: Boolean(payment.paid),
              status: payment.status || (payment.paid ? 'paid' : 'pending'),
            })),
          },
          journeyNotes: normalizedJourney.notes
            ? {
                create: {
                  notes: normalizedJourney.notes,
                },
              }
            : undefined,
          journeySteps: {
            create: normalizedJourney.steps,
          },
        },
      });

      return res.status(201).json({ id: client.id });
    } catch (error) {
      next(error);
    }
  },

  update: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const { companyName, responsible, whatsapp, email, address, observations, segment, status, billingType, customStatus, journey } = req.body;
      if (billingType !== undefined && billingType !== 'monthly' && billingType !== 'hybrid') {
        throw new Error('Informe um tipo de cliente válido.');
      }
      const normalizedJourney = normalizeJourneyPayload(journey);

      await prisma.$transaction(async (transaction) => {
        const client = await transaction.client.update({
          where: { id: id ?? '' },
          data: {
            companyName,
            responsible,
            whatsapp,
            email,
            address,
            observations,
            segment,
            status: status || 'active',
            billingType,
            customStatus,
            journeyNotes: {
              upsert: {
                create: { notes: normalizedJourney.notes },
                update: { notes: normalizedJourney.notes },
              },
            },
            journeySteps: {
              deleteMany: {},
              create: normalizedJourney.steps,
            },
          },
        });

        const canceled = normalizedJourney.steps.some((step: any) => step.stepId === 'cancelled' && step.done);
        const recurringContract = await transaction.recurringContract.findUnique({ where: { clientId: id ?? '' } });

        if (client.status !== 'active' || canceled || client.billingType === 'hybrid') {
          if (recurringContract) {
            await transaction.recurringContract.update({
              where: { id: recurringContract.id },
              data: {
                status: 'inactive',
                suspendedReason: canceled ? 'cancelled' : 'client_inactive',
              },
            });
          }
          await transaction.payment.deleteMany({
            where: {
              clientId: client.id,
              description: 'Mensalidade',
              paid: false,
              forecastStatus: 'projection',
            },
          });
        } else if (recurringContract && !recurringContract.requiresReview) {
          await transaction.recurringContract.update({
            where: { id: recurringContract.id },
            data: { status: 'active', suspendedReason: null },
          });
        }
      });

      return res.json({ id });
    } catch (error) {
      next(error);
    }
  },

  remove: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      await prisma.client.delete({ where: { id: id ?? '' } });
      return res.status(204).send();
    } catch (error) {
      next(error);
    }
  },

  saveRecurringContract: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const contract = await saveRecurringContract(id ?? '', req.body);
      return res.status(200).json({ id: contract.id });
    } catch (error) {
      next(error);
    }
  },

  updatePayment: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const clientId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const paymentId = Array.isArray(req.params.paymentId) ? req.params.paymentId[0] : req.params.paymentId;
      const { paid, paymentDate, reason, manuallyValidated } = req.body;

      if (typeof manuallyValidated === 'boolean') {
        const id = await setManualPaymentValidation(clientId ?? '', paymentId ?? '', manuallyValidated);
        return res.json({ id });
      }

      if (typeof paid === 'boolean') {
        const payment = await updateRecurringPayment(clientId ?? '', paymentId ?? '', paid, paymentDate);
        return res.json({ id: payment.id });
      }

      if (typeof reason !== 'string') {
        throw new Error('Informe os dados que deseja atualizar.');
      }

      const payment = await prisma.payment.updateMany({
        where: { id: paymentId ?? '', clientId: clientId ?? '' },
        data: { reason: reason.trim() || null },
      });

      if (!payment.count) {
        throw new Error('Cobrança não encontrada.');
      }

      return res.json({ id: paymentId });
    } catch (error) {
      next(error);
    }
  },

  addPayments: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const clientId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const payments = Array.isArray(req.body) ? req.body : [];

      await prisma.payment.createMany({
        data: payments.map((payment: any) => ({
          clientId: clientId ?? '',
          description: payment.description,
          reason: payment.reason || null,
          value: payment.value,
          promotionalValue: payment.promotionalValue ?? null,
          fixedValue: payment.fixedValue ?? null,
          dueDate: payment.dueDate ? new Date(payment.dueDate) : null,
          month: payment.month || null,
          createdMonth: payment.createdMonth || null,
          structureGroupId: payment.structureGroupId || null,
          paymentDate: payment.paymentDate ? new Date(payment.paymentDate) : null,
          paid: Boolean(payment.paid),
          status: payment.status || (payment.paid ? 'paid' : 'pending'),
        })),
      });

      return res.status(201).json({ success: true });
    } catch (error) {
      next(error);
    }
  },

  deletePayment: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const clientId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const paymentId = Array.isArray(req.params.paymentId) ? req.params.paymentId[0] : req.params.paymentId;
      const payment = await prisma.payment.findFirst({
        where: { id: paymentId ?? '', clientId: clientId ?? '' },
      });

      if (!payment) {
        throw new Error('Cobrança não encontrada.');
      }

      if (payment.paid) {
        throw new Error('Pagamentos recebidos não podem ser excluídos; atualize o status para corrigir o registro.');
      }

      await prisma.payment.delete({ where: { id: payment.id } });
      return res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
};
