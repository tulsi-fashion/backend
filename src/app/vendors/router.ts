import express from 'express';
import VendorService from './service';
import handleAuthorization from '../../middleware/handleAuthorization';
import dtoValidationMiddleware from '../../middleware/validation';
import { run } from '../../common/routeHelper';
import { CreateVendorPurchaseDTO, VendorPaymentDTO, UpdateVendorDTO } from './dto';

const router = express.Router();
const s = VendorService;

router.get('/', handleAuthorization, run(req => s.listVendorsService(req)));
router.get('/summary', handleAuthorization, run(req => s.summaryService(req)));
router.post('/purchases', handleAuthorization, dtoValidationMiddleware(CreateVendorPurchaseDTO), run(req => s.createPurchaseService(req)));
router.delete('/purchases/:purchaseId', handleAuthorization, run(req => s.deletePurchaseService(req)));
router.delete('/payments/:paymentId', handleAuthorization, run(req => s.deletePaymentService(req)));
router.get('/:id', handleAuthorization, run(req => s.getVendorService(req)));
router.put('/:id', handleAuthorization, dtoValidationMiddleware(UpdateVendorDTO, true), run(req => s.updateVendorService(req)));
router.post('/:id/payments', handleAuthorization, dtoValidationMiddleware(VendorPaymentDTO), run(req => s.addPaymentService(req)));

export default router;
