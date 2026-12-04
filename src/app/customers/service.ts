import { Op, fn, col, literal } from 'sequelize';
import Handler from '../../common/handler';
import { RES_MESSAGE, RES_STATUS, STATUS_CODE } from '../../common/statusMessageCode';
import Customer from '../../models/Customer';
import Sale from '../../models/Sale';
import SaleItem from '../../models/SaleItem';
import Credit from '../../models/Credit';
import PartialPayment from '../../models/PartialPayment';
import { db } from '../../config/db';
import { lockShopForNumbering, ensureCustomerNo } from '../../common/invoiceNumber';

class CustomerService {
  async createCustomerService(req: any) {
    try {
      const { name, phone, email, company, address, notes } = req.body;
      const shopId = req.shopId;

      // Check for duplicate phone in shop
      const existing = await Customer.findOne({ where: { phone, shop_id: shopId } });
      if (existing) {
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC409, 'A customer with this phone number already exists');
      }

      const customer = await db.transaction(async (t) => {
        await lockShopForNumbering(shopId, t);
        const c = await Customer.create({
          shop_id: shopId,
          name,
          phone,
          phone_code: '91',
          email: email || null,
          company: company || null,
          address: address || null,
          notes: notes || null,
        }, { transaction: t });
        await ensureCustomerNo(c, shopId, t);
        return c;
      });

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC201, RES_MESSAGE.EM201, { customer });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async getAllCustomersService(req: any) {
    try {
      const shopId = req.shopId;
      const { search, page = 1, limit = 50 } = req.query;

      // ── Filters (all optional) ──
      // status: all | due (open balance) | paid (has bills, nothing open) | no_bills
      // min/max_purchases, min/max_due: amount ranges; min_bills: at least N bills
      // from/to (YYYY-MM-DD): has at least one bill in that date range
      // sort: name | purchases | due | bills | recent (last bill) | newest (customer added)
      const num = (v: any) => (v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
      const isDate = (v: any) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
      const status = ['due', 'paid', 'no_bills'].includes(req.query.status) ? req.query.status : 'all';
      const minPurchases = num(req.query.min_purchases);
      const maxPurchases = num(req.query.max_purchases);
      const minDue = num(req.query.min_due);
      const maxDue = num(req.query.max_due);
      const minBills = num(req.query.min_bills);
      const from = isDate(req.query.from) ? req.query.from : null;
      const to = isDate(req.query.to) ? req.query.to : null;

      // Correlated subqueries on the outer "Customer" row (only numbers/dates ever reach SQL, via escape)
      const OWN = `s.customer_id = "Customer"."id" AND s.shop_id = "Customer"."shop_id"`;
      const PURCHASES = `(SELECT COALESCE(SUM(s.total), 0) FROM sales s WHERE ${OWN})`;
      const BILLS = `(SELECT COUNT(*) FROM sales s WHERE ${OWN})`;
      const LAST_BILL = `(SELECT MAX(s.date) FROM sales s WHERE ${OWN})`;
      const DUE = `(SELECT COALESCE(SUM(p.amount_due), 0) FROM partial_payments p
        WHERE p.customer_id = "Customer"."id" AND p.shop_id = "Customer"."shop_id" AND p.status = 'open')`;
      const esc = (v: string | number) => db.escape(v);

      // conditions shared by every status tab (search + advanced filters)
      const base: any[] = [{ shop_id: shopId }];
      if (search) {
        base.push({
          [Op.or]: [
            { name: { [Op.iLike]: `%${search}%` } },
            { phone: { [Op.iLike]: `%${search}%` } },
            { company: { [Op.iLike]: `%${search}%` } },
          ],
        });
      }
      if (minPurchases !== null) base.push(literal(`${PURCHASES} >= ${esc(minPurchases)}`));
      if (maxPurchases !== null) base.push(literal(`${PURCHASES} <= ${esc(maxPurchases)}`));
      if (minDue !== null) base.push(literal(`${DUE} >= ${esc(minDue)}`));
      if (maxDue !== null) base.push(literal(`${DUE} <= ${esc(maxDue)}`));
      if (minBills !== null) base.push(literal(`${BILLS} >= ${esc(minBills)}`));
      if (from || to) {
        base.push(literal(`EXISTS (SELECT 1 FROM sales s WHERE ${OWN}
          ${from ? `AND s.date >= ${esc(from)}` : ''} ${to ? `AND s.date <= ${esc(to)}` : ''})`));
      }

      const STATUS_COND: Record<string, any> = {
        due: literal(`${DUE} > 0`),
        paid: literal(`${BILLS} > 0 AND ${DUE} = 0`),
        no_bills: literal(`${BILLS} = 0`),
      };
      const where: any = { [Op.and]: status === 'all' ? base : [...base, STATUS_COND[status]] };

      const SORTS: Record<string, any[]> = {
        name: [['name', 'ASC']],
        purchases: [[literal(PURCHASES), 'DESC'], ['name', 'ASC']],
        due: [[literal(DUE), 'DESC'], ['name', 'ASC']],
        bills: [[literal(BILLS), 'DESC'], ['name', 'ASC']],
        recent: [literal(`${LAST_BILL} DESC NULLS LAST`), ['name', 'ASC']],
        newest: [['created_at', 'DESC']],
      };
      const order = SORTS[req.query.sort] || SORTS.name;

      const offset = (Number(page) - 1) * Number(limit);

      // customer counts per status tab (same search + advanced filters)
      const countFor = (extra?: any) => Customer.count({ where: { [Op.and]: extra ? [...base, extra] : base } });
      const [{ count, rows: customers }, cAll, cDue, cPaid, cNoBills] = await Promise.all([
        Customer.findAndCountAll({
          where,
          distinct: true,
          col: 'id',
          order,
          limit: Number(limit),
          offset,
        }),
        countFor(),
        countFor(STATUS_COND.due),
        countFor(STATUS_COND.paid),
        countFor(STATUS_COND.no_bills),
      ]);

      // Per-customer totals for this page of customers
      const ids = customers.map(c => c.id);
      const [salesAgg, dueAgg] = ids.length
        ? await Promise.all([
            Sale.findAll({
              where: { customer_id: { [Op.in]: ids }, shop_id: shopId },
              attributes: [
                'customer_id',
                [fn('SUM', col('total')), 'total_purchases'],
                [fn('COUNT', col('id')), 'invoice_count'],
                [fn('MAX', col('date')), 'last_bill_date'],
              ],
              group: ['customer_id'],
              raw: true,
            }) as Promise<any[]>,
            PartialPayment.findAll({
              where: { customer_id: { [Op.in]: ids }, shop_id: shopId, status: 'open' },
              attributes: ['customer_id', [fn('SUM', col('amount_due')), 'balance_due']],
              group: ['customer_id'],
              raw: true,
            }) as Promise<any[]>,
          ])
        : [[], []];
      const salesById = new Map(salesAgg.map((r: any) => [r.customer_id, r]));
      const dueById = new Map(dueAgg.map((r: any) => [r.customer_id, r]));

      const customersWithStats = customers.map(c => ({
        ...c.toJSON(),
        total_purchases: Number(salesById.get(c.id)?.total_purchases || 0),
        invoice_count: Number(salesById.get(c.id)?.invoice_count || 0),
        balance_due: Number(dueById.get(c.id)?.balance_due || 0),
        last_bill_date: salesById.get(c.id)?.last_bill_date || null,
      }));

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, {
        customers: customersWithStats,
        counts: { all: cAll, due: cDue, paid: cPaid, no_bills: cNoBills },
        total: count,
        page: Number(page),
        totalPages: Math.ceil(count / Number(limit)),
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async getCustomerByIdService(req: any) {
    try {
      const { id } = req.params;
      const shopId = req.shopId;

      const customer = await Customer.findOne({
        where: { id, shop_id: shopId },
      });

      if (!customer) {
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, RES_MESSAGE.EM404);
      }

      // Get all sales
      const sales = await Sale.findAll({
        where: { customer_id: id, shop_id: shopId },
        include: [{ model: SaleItem }],
        order: [['date', 'DESC']],
        limit: 20,
      });

      // Get credit ledger
      const creditRows = await Credit.findAll({
        where: { customer_id: id, shop_id: shopId },
        order: [['date', 'DESC']],
        limit: 20,
      });
      // `reference` holds the bill's invoice_no; resolve it to the bill id so the UI can open that bill
      const refs = [...new Set(creditRows.map(c => c.reference).filter(Boolean))];
      const refSales = refs.length
        ? await Sale.findAll({ where: { shop_id: shopId, invoice_no: { [Op.in]: refs } }, attributes: ['id', 'invoice_no'], raw: true })
        : [];
      const saleIdByInvoice = new Map(refSales.map((s: any) => [s.invoice_no, s.id]));
      const credits = creditRows.map(c => ({ ...c.toJSON(), sale_id: saleIdByInvoice.get(c.reference) || null }));

      // Get open partial payments
      const partialPayments = await PartialPayment.findAll({
        where: { customer_id: id, shop_id: shopId, status: 'open' },
        order: [['date', 'DESC']],
      });

      // Calculate stats
      const totalPurchases = sales.reduce((sum, s) => sum + Number(s.total), 0);
      const totalDue = partialPayments.reduce((sum, p) => sum + Number(p.amount_due), 0);

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, {
        customer,
        sales,
        credits,
        partial_payments: partialPayments,
        stats: {
          total_purchases: totalPurchases,
          total_due: totalDue,
          invoice_count: sales.length,
        },
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async updateCustomerService(req: any) {
    try {
      const { id } = req.params;
      const shopId = req.shopId;
      const { name, phone, email, company, address, notes } = req.body;

      const customer = await Customer.findOne({ where: { id, shop_id: shopId } });
      if (!customer) {
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, RES_MESSAGE.EM404);
      }

      // Check phone uniqueness if changing
      if (phone && phone !== customer.phone) {
        const existing = await Customer.findOne({ where: { phone, shop_id: shopId } });
        if (existing) {
          return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC409, 'A customer with this phone number already exists');
        }
      }

      const updateData: any = {};
      if (name !== undefined) updateData.name = name;
      if (phone !== undefined) updateData.phone = phone;
      if (email !== undefined) updateData.email = email;
      if (company !== undefined) updateData.company = company;
      if (address !== undefined) updateData.address = address;
      if (notes !== undefined) updateData.notes = notes;

      await customer.update(updateData);

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM208, { customer });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async deleteCustomerService(req: any) {
    try {
      const { id } = req.params;
      const shopId = req.shopId;

      const customer = await Customer.findOne({ where: { id, shop_id: shopId } });
      if (!customer) {
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, RES_MESSAGE.EM404);
      }

      await customer.destroy();

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM210, null);
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async getCustomerStatsService(req: any) {
    try {
      const { id } = req.params;
      const shopId = req.shopId;

      const customer = await Customer.findOne({ where: { id, shop_id: shopId } });
      if (!customer) {
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, RES_MESSAGE.EM404);
      }

      const salesAgg = await Sale.findOne({
        where: { customer_id: id, shop_id: shopId },
        attributes: [
          [fn('SUM', col('total')), 'total_purchases'],
          [fn('COUNT', col('id')), 'invoice_count'],
        ],
        raw: true,
      }) as any;

      const dueAgg = await PartialPayment.findOne({
        where: { customer_id: id, shop_id: shopId, status: 'open' },
        attributes: [
          [fn('SUM', col('amount_due')), 'total_due'],
        ],
        raw: true,
      }) as any;

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, {
        customer,
        stats: {
          total_purchases: Number(salesAgg?.total_purchases || 0),
          invoice_count: Number(salesAgg?.invoice_count || 0),
          total_due: Number(dueAgg?.total_due || 0),
        },
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }
}

export default new CustomerService();


