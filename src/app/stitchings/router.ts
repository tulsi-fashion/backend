import express from 'express';
import StitchingService from './service';
import { RES_MESSAGE, RES_STATUS, STATUS_CODE } from '../../common/statusMessageCode';
import Handler from '../../common/handler';
import handleAuthorization from '../../middleware/handleAuthorization';

class StitchingRouterClass {
  public router = express.Router();

  constructor() {
    this.initializeRoutes();
  }

  private async suggestions(req: any, res: any): Promise<void> {
    try {
      const result = await StitchingService.getSuggestionsService(req);
      res.status((result as any)?.success?.statusCode || (result as any)?.error?.statusCode).json(result);
    } catch (error: any) {
      res.status(STATUS_CODE.EC500).json(Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500));
    }
  }

  private initializeRoutes(): void {
    // GET /api/stitchings/suggestions?phone=9876543210  (or ?customer_id=...)
    this.router.get('/suggestions', handleAuthorization, this.suggestions.bind(this));
  }
}

export default new StitchingRouterClass().router;
