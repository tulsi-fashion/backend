import { Op, fn, col } from 'sequelize';
import Handler from '../../common/handler';
import { RES_MESSAGE, RES_STATUS, STATUS_CODE } from '../../common/statusMessageCode';
import { db } from '../../config/db';
import Vendor from '../../models/Vendor';
import VendorPurchase from '../../models/VendorPurchase';
import VendorPayment from '../../models/VendorPayment';

const r2 = (n: number) => Math.round(n * 100) / 100;

const byDate = (a: { date: string; created_at: Date }, b: { date: string; created_at: Date }) =>
  a.date === b.date ? +new Date(a.created_at) - +new Date(b.created_at) : a.date < b.date ? -1 : 1;

/**
 * Work out paid/due per purchase, plus each purchase's own payment history.
 * Payments made for a specific purchase go to that purchase first; everything else
 * (general payments + any overflow) is applied to the oldest unpaid purchases, oldest payment first.
 */
function allocate(purchases: VendorPurchase[], payments: VendorPayment[]) {
  const sorted = [...purchases].sort(byDate);
  const pays = [...payments].sort(byDate);
  const byId = new Map(sorted.map(p => [p.id, p]));
  const paid = new Map<string, number>();
  const parts = new Map<string, { payment: VendorPayment; amount: number }[]>();
  const give = (purchaseId: string, payment: VendorPayment, amount: number) => {
    paid.set(purchaseId, (paid.get(purchaseId) || 0) + amount);
    parts.set(purchaseId, [...(parts.get(purchaseId) || []), { payment, amount }]);
  };

  // 1) payments tied to a purchase; overflow joins the general pool
  const pool: { payment: VendorPayment; left: number }[] = [];
  for (const pay of pays) {
    const target = pay.purchase_id ? byId.get(pay.purchase_id) : undefined;
    let left = Number(pay.amount);
    if (target) {
      const use = Math.min(Number(target.total_cost) - (paid.get(target.id) || 0), left);
      if (use > 0) { give(target.id, pay, use); left -= use; }
    }
    if (left > 0.004) pool.push({ payment: pay, left });
  }

  // 2) general money → oldest unpaid purchase first
  let i = 0;
  for (const p of sorted) {
    let room = Number(p.total_cost) - (paid.get(p.id) || 0);
    while (room > 0.004 && i < pool.length) {
      const use = Math.min(room, pool[i].left);
      give(p.id, pool[i].payment, use);
      room -= use;
      pool[i].left -= use;
      if (pool[i].left <= 0.004) i++;
    }
  }

  return sorted.reverse().map(p => {
    const total = Number(p.total_cost);
    const pPaid = r2(paid.get(p.id) || 0);
    const due = r2(total - pPaid);
    // Per-purchase timeline in date order, with the balance left after each payment
    let balance = total;
    const history = (parts.get(p.id) || [])
      .sort((a, b) => byDate(a.payment, b.payment))
      .map(({ payment, amount }) => {
        balance = r2(balance - amount);
        return {
          payment_id: payment.id,
          date: payment.date,
          amount: r2(amount),
          full_amount: Number(payment.amount),
          payment_method: payment.payment_method,
          notes: payment.notes,
          receipt_url: payment.receipt_url,
          direct: payment.purchase_id === p.id,
          balance_after: balance,
        };
      });
    return {
      ...p.toJSON(),
      qty: Number(p.qty),
      unit_cost: Number(p.unit_cost),
      total_cost: total,
      paid: pPaid,
      due,
      status: due <= 0 ? 'paid' : pPaid > 0 ? 'partial' : 'due',
      history,
    };
  });
}

async function vendorTotals(shopId: string, vendorIds?: string[]) {
  const where: any = { shop_id: shopId };
  if (vendorIds) where.vendor_id = vendorIds;
  const [purchaseRows, paymentRows] = await Promise.all([
    VendorPurchase.findAll({
      where,
      attributes: ['vendor_id', [fn('SUM', col('total_cost')), 'total'], [fn('COUNT', col('id')), 'count'], [fn('MAX', col('date')), 'last_date']],
      group: ['vendor_id'],
      raw: true,
    }) as any,
    VendorPayment.findAll({
      where,
      attributes: ['vendor_id', [fn('SUM', col('amount')), 'total']],
      group: ['vendor_id'],
      raw: true,
    }) as any,
  ]);
  const map = new Map<string, { total_purchase: number; total_paid: number; purchase_count: number; last_purchase_date: string | null }>();
  for (const r of purchaseRows) {
    map.set(r.vendor_id, { total_purchase: Number(r.total) || 0, total_paid: 0, purchase_count: Number(r.count) || 0, last_purchase_date: r.last_date });
  }
  for (const r of paymentRows) {
    const m = map.get(r.vendor_id) || { total_purchase: 0, total_paid: 0, purchase_count: 0, last_purchase_date: null };
    m.total_paid = Number(r.total) || 0;
    map.set(r.vendor_id, m);
  }
  return map;
}

function withDue(t: { total_purchase: number; total_paid: number } | undefined) {
  const total_purchase = r2(t?.total_purchase || 0);
  const total_paid = r2(t?.total_paid || 0);
  return { total_purchase, total_paid, due: r2(Math.max(0, total_purchase - total_paid)) };
}

class VendorService {
  async listVendorsService(req: any) {
    try {
      const shopId = req.shopId;
      const search = String(req.query.search || '').trim();
      const where: any = { shop_id: shopId };
      if (search) {
        where[Op.or] = [{ name: { [Op.iLike]: `%${search}%` } }, { phone: { [Op.iLike]: `%${search}%` } }];
      }
      const vendors = await Vendor.findAll({ where, order: [['name', 'ASC']] });
      const totals = await vendorTotals(shopId, vendors.map(v => v.id));
      const rows = vendors.map(v => {
        const t = totals.get(v.id);
        return {
          ...v.toJSON(),
          ...withDue(t),
          purchase_count: t?.purchase_count || 0,
          last_purchase_date: t?.last_purchase_date || null,
        };
      });
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, { vendors: rows });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async getVendorService(req: any) {
    try {
      const shopId = req.shopId;
      const vendor = await Vendor.findOne({ where: { id: req.params.id, shop_id: shopId } });
      if (!vendor) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, 'Vendor not found');

      const [purchases, payments] = await Promise.all([
        VendorPurchase.findAll({ where: { shop_id: shopId, vendor_id: vendor.id } }),
        VendorPayment.findAll({ where: { shop_id: shopId, vendor_id: vendor.id }, order: [['date', 'DESC'], ['created_at', 'DESC']] }),
      ]);
      const total_purchase = purchases.reduce((s, p) => s + Number(p.total_cost), 0);
      const total_paid = payments.reduce((s, p) => s + Number(p.amount), 0);
      const purchaseNames = new Map(purchases.map(p => [p.id, p.item_name]));

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, {
        vendor,
        summary: { ...withDue({ total_purchase, total_paid }), purchase_count: purchases.length },
        purchases: allocate(purchases, payments),
        payments: payments.map(p => ({
          ...p.toJSON(),
          amount: Number(p.amount),
          purchase_item: p.purchase_id ? purchaseNames.get(p.purchase_id) || null : null,
        })),
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  /** Records a purchase; vendor is found by mobile number or created automatically. */
  async createPurchaseService(req: any) {
    const t = await db.transaction();
    try {
      const shopId = req.shopId;
      const { vendor_name, vendor_phone, item_name, qty, total_cost, photo_urls, date, notes, amount_paid, payment_method } = req.body;
      const total = r2(Number(total_cost));
      const paidNow = r2(Number(amount_paid) || 0);
      if (paidNow > total) {
        await t.rollback();
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC400, `Paid amount can't be more than total (₹${total})`);
      }

      let vendor = await Vendor.findOne({ where: { shop_id: shopId, phone: vendor_phone }, transaction: t });
      const vendorCreated = !vendor;
      if (!vendor) {
        vendor = await Vendor.create({ shop_id: shopId, name: String(vendor_name).trim(), phone: vendor_phone }, { transaction: t });
      }

      const purchase = await VendorPurchase.create({
        shop_id: shopId,
        vendor_id: vendor.id,
        item_name: String(item_name).trim(),
        qty: Number(qty),
        unit_cost: r2(total / Number(qty)), // derived, for reference only
        total_cost: total,
        photo_urls: Array.isArray(photo_urls) ? photo_urls.filter(u => typeof u === 'string' && u) : [],
        date,
        notes: notes?.trim() || null,
      }, { transaction: t });

      if (paidNow > 0) {
        await VendorPayment.create({
          shop_id: shopId,
          vendor_id: vendor.id,
          purchase_id: purchase.id,
          amount: paidNow,
          payment_method: payment_method || 'Cash',
          date,
          notes: 'Paid with purchase',
        }, { transaction: t });
      }

      await t.commit();
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC201, RES_MESSAGE.EM201, { vendor, purchase, vendor_created: vendorCreated });
    } catch (error: any) {
      await t.rollback();
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async addPaymentService(req: any) {
    try {
      const shopId = req.shopId;
      const vendor = await Vendor.findOne({ where: { id: req.params.id, shop_id: shopId } });
      if (!vendor) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, 'Vendor not found');

      const amount = r2(Number(req.body.amount));
      const purchaseId: string | null = req.body.purchase_id || null;

      if (purchaseId) {
        // Paying one specific purchase — limit to that purchase's remaining due
        const [purchases, payments] = await Promise.all([
          VendorPurchase.findAll({ where: { shop_id: shopId, vendor_id: vendor.id } }),
          VendorPayment.findAll({ where: { shop_id: shopId, vendor_id: vendor.id } }),
        ]);
        const target = allocate(purchases, payments).find(p => p.id === purchaseId);
        if (!target) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, 'Purchase not found');
        if (amount > target.due) {
          return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC400, `Amount is more than this purchase's due (₹${target.due})`);
        }
      } else {
        const due = withDue((await vendorTotals(shopId, [vendor.id])).get(vendor.id)).due;
        if (amount > due) {
          return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC400, `Amount is more than remaining due (₹${due})`);
        }
      }

      const payment = await VendorPayment.create({
        shop_id: shopId,
        vendor_id: vendor.id,
        purchase_id: purchaseId,
        amount,
        payment_method: req.body.payment_method || 'Cash',
        date: req.body.date,
        notes: req.body.notes?.trim() || null,
        receipt_url: req.body.receipt_url || null,
      });
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC201, RES_MESSAGE.EM201, { payment });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async updateVendorService(req: any) {
    try {
      const shopId = req.shopId;
      const vendor = await Vendor.findOne({ where: { id: req.params.id, shop_id: shopId } });
      if (!vendor) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, 'Vendor not found');
      const { name, phone, notes } = req.body;
      if (phone && phone !== vendor.phone) {
        const clash = await Vendor.findOne({ where: { shop_id: shopId, phone } });
        if (clash) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC409, 'Another vendor already has this mobile number');
      }
      await vendor.update({
        ...(name !== undefined && { name: String(name).trim() }),
        ...(phone !== undefined && { phone }),
        ...(notes !== undefined && { notes: notes?.trim() || null }),
      });
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM208, { vendor });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  /** Deletes a purchase along with the payment recorded with it. */
  async deletePurchaseService(req: any) {
    const t = await db.transaction();
    try {
      const shopId = req.shopId;
      const purchase = await VendorPurchase.findOne({ where: { id: req.params.purchaseId, shop_id: shopId }, transaction: t });
      if (!purchase) { await t.rollback(); return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, 'Purchase not found'); }
      await VendorPayment.destroy({ where: { shop_id: shopId, purchase_id: purchase.id }, transaction: t });
      await purchase.destroy({ transaction: t });
      await t.commit();
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, { deleted: true });
    } catch (error: any) {
      await t.rollback();
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async deletePaymentService(req: any) {
    try {
      const shopId = req.shopId;
      const n = await VendorPayment.destroy({ where: { id: req.params.paymentId, shop_id: shopId } });
      if (!n) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, 'Payment not found');
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, { deleted: true });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  /** Totals only — used by the dashboard analytics. */
  async summaryService(req: any) {
    try {
      const shopId = req.shopId;
      const from = String(req.query.from || '');
      const to = String(req.query.to || '');
      const range = from && to ? { date: { [Op.between]: [from, to] } } : {};
      const [allPurchase, allPaid, periodPurchase, periodPaid, vendorCount] = await Promise.all([
        VendorPurchase.sum('total_cost', { where: { shop_id: shopId } }),
        VendorPayment.sum('amount', { where: { shop_id: shopId } }),
        VendorPurchase.sum('total_cost', { where: { shop_id: shopId, ...range } }),
        VendorPayment.sum('amount', { where: { shop_id: shopId, ...range } }),
        Vendor.count({ where: { shop_id: shopId } }),
      ]);
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, {
        vendor_count: vendorCount,
        total_due: r2(Math.max(0, (Number(allPurchase) || 0) - (Number(allPaid) || 0))),
        period_purchase: r2(Number(periodPurchase) || 0),
        period_paid: r2(Number(periodPaid) || 0),
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }
}

export default new VendorService();
