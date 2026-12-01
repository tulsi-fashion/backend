import Handler from './handler';
import { RES_MESSAGE, RES_STATUS, STATUS_CODE } from './statusMessageCode';

/** Wraps a service call in the standard response/500 handling used by every router. */
export function run(service: (req: any) => Promise<any>) {
  return async (req: any, res: any) => {
    try {
      const result = await service(req);
      res.status(result?.success?.statusCode || result?.error?.statusCode).json(result);
    } catch {
      res.status(STATUS_CODE.EC500).json(Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500));
    }
  };
}
