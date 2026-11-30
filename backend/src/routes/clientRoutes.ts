import { Router } from 'express';
import { clientController } from '../controllers/clientController';

const router = Router();

router.get('/', clientController.list);
router.post('/', clientController.create);
router.post('/:id/recurring-contract', clientController.saveRecurringContract);
router.post('/:id/payments', clientController.addPayments);
router.patch('/:id/payments/:paymentId', clientController.updatePayment);
router.delete('/:id/payments/:paymentId', clientController.deletePayment);
router.put('/:id', clientController.update);
router.delete('/:id', clientController.remove);

export default router;
