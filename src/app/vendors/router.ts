import express from 'express';
import VendorService from './service';
import handleAuthorization from '../../middleware/handleAuthorization';
import dtoValidationMiddleware from '../../middleware/validation';
import { run } from '../../common/routeHelper';
import { CreateVendorDTO, CreateVendorPurchaseDTO, VendorPaymentDTO, UpdateVendorDTO, VendorStatusDTO } from './dto';

const router = express.Router();
const s = VendorService;

router.get('/', handleAuthorization, run(req => s.listVendorsService(req)));
router.post('/', handleAuthorization, dtoValidationMiddleware(CreateVendorDTO), run(req => s.createVendorService(req)));
router.get('/options', handleAuthorization, run(req => s.vendorOptionsService(req)));
router.get('/summary', handleAuthorization, run(req => s.summaryService(req)));
router.post('/purchases', handleAuthorization, dtoValidationMiddleware(CreateVendorPurchaseDTO), run(req => s.createPurchaseService(req)));
router.delete('/purchases/:purchaseId', handleAuthorization, run(req => s.deletePurchaseService(req)));
router.delete('/payments/:paymentId', handleAuthorization, run(req => s.deletePaymentService(req)));
router.get('/:id', handleAuthorization, run(req => s.getVendorService(req)));
router.put('/:id', handleAuthorization, dtoValidationMiddleware(UpdateVendorDTO, true), run(req => s.updateVendorService(req)));
router.patch('/:id/status', handleAuthorization, dtoValidationMiddleware(VendorStatusDTO), run(req => s.setVendorStatusService(req)));
router.delete('/:id', handleAuthorization, run(req => s.deleteVendorService(req)));
router.post('/:id/payments', handleAuthorization, dtoValidationMiddleware(VendorPaymentDTO), run(req => s.addPaymentService(req)));

export default router;
