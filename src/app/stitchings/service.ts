import { Op } from 'sequelize';
import Handler from '../../common/handler';
import { RES_MESSAGE, RES_STATUS, STATUS_CODE } from '../../common/statusMessageCode';
import Customer from '../../models/Customer';
import Stitching, { MEASUREMENT_KEYS } from '../../models/Stitching';

class StitchingService {
  /**
   * Past measurements for a customer (by phone or customer_id), newest first,
   * with identical measurement sets collapsed so each suggestion is distinct.
   */
  async getSuggestionsService(req: any) {
    try {
      const shopId = req.shopId;
      const phone = String(req.query.phone || '').replace(/\D/g, '');
      let customerId = req.query.customer_id ? String(req.query.customer_id) : '';

      if (!customerId) {
        if (phone.length !== 10) {
          return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, { suggestions: [] });
        }
        const customer = await Customer.findOne({ where: { phone, shop_id: shopId }, attributes: ['id'] });
        if (!customer) {
          return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, { suggestions: [] });
        }
        customerId = customer.id;
      }

      const rows = await Stitching.findAll({
        where: { shop_id: shopId, customer_id: customerId, [Op.or]: MEASUREMENT_KEYS.map(k => ({ [k]: { [Op.ne]: null } })) },
        order: [['created_at', 'DESC'], ['piece_no', 'ASC']],
        limit: 60,
      });

      const seen = new Set<string>();
      const suggestions: any[] = [];
      for (const r of rows) {
        const values: Record<string, number | null> = {};
        for (const k of MEASUREMENT_KEYS) {
          const v = (r as any)[k];
          values[k] = v === null || v === undefined ? null : Number(v);
        }
        const sig = `${(r.label || '').toLowerCase()}|${MEASUREMENT_KEYS.map(k => values[k] ?? '').join(',')}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        suggestions.push({
          id: r.id,
          label: r.label || r.product_name || 'Measurement',
          product_name: r.product_name,
          size: r.size,
          invoice_no: r.invoice_no,
          date: r.date,
          notes: r.notes,
          ...values,
        });
        if (suggestions.length >= 8) break;
      }

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, { suggestions });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }
}

export default new StitchingService();
