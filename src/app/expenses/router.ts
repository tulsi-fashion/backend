import express from 'express';
import ExpenseService from './service';
import handleAuthorization from '../../middleware/handleAuthorization';
import dtoValidationMiddleware from '../../middleware/validation';
import { run } from '../../common/routeHelper';
import { ExpenseDTO } from './dto';

const router = express.Router();
const s = ExpenseService;

router.get('/', handleAuthorization, run(req => s.listService(req)));
router.get('/summary', handleAuthorization, run(req => s.summaryService(req)));
router.post('/', handleAuthorization, dtoValidationMiddleware(ExpenseDTO), run(req => s.createService(req)));
router.put('/:id', handleAuthorization, dtoValidationMiddleware(ExpenseDTO), run(req => s.updateService(req)));
router.delete('/:id', handleAuthorization, run(req => s.deleteService(req)));

export default router;
