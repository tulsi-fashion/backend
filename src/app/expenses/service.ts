import { Op, fn, col } from 'sequelize';
import Handler from '../../common/handler';
import { RES_MESSAGE, RES_STATUS, STATUS_CODE } from '../../common/statusMessageCode';
import Expense from '../../models/Expense';

const r2 = (n: number) => Math.round(n * 100) / 100;

function filters(req: any) {
  const where: any = { shop_id: req.shopId };
  const { from, to, category, search } = req.query;
  if (from && to) where.date = { [Op.between]: [from, to] };
  else if (from) where.date = { [Op.gte]: from };
  else if (to) where.date = { [Op.lte]: to };
  if (category) where.category = category;
  if (search) {
    const q = `%${String(search).trim()}%`;
    where[Op.or] = [{ title: { [Op.iLike]: q } }, { notes: { [Op.iLike]: q } }, { category: { [Op.iLike]: q } }];
  }
  return where;
}

async function byCategory(where: any) {
  const rows = (await Expense.findAll({
    where,
    attributes: ['category', [fn('SUM', col('amount')), 'total'], [fn('COUNT', col('id')), 'count']],
    group: ['category'],
    order: [[fn('SUM', col('amount')), 'DESC']],
    raw: true,
  })) as any[];
  return rows.map(r => ({ category: r.category, total: r2(Number(r.total) || 0), count: Number(r.count) || 0 }));
}

function clean(body: any) {
  return {
    category: String(body.category).trim(),
    title: body.title?.trim() || null,
    amount: r2(Number(body.amount)),
    payment_method: body.payment_method || 'Cash',
    date: body.date,
    notes: body.notes?.trim() || null,
    receipt_url: body.receipt_url || null,
  };
}

class ExpenseService {
  async listService(req: any) {
    try {
      const where = filters(req);
      const [expenses, categories, used] = await Promise.all([
        Expense.findAll({ where, order: [['date', 'DESC'], ['created_at', 'DESC']], limit: 500 }),
        byCategory(where),
        Expense.findAll({ where: { shop_id: req.shopId }, attributes: [[fn('DISTINCT', col('category')), 'category']], raw: true }) as any,
      ]);
      const total = categories.reduce((s, c) => s + c.total, 0);
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, {
        expenses: expenses.map(e => ({ ...e.toJSON(), amount: Number(e.amount) })),
        summary: { total: r2(total), count: expenses.length, by_category: categories },
        used_categories: (used as any[]).map(u => u.category).filter(Boolean).sort(),
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async createService(req: any) {
    try {
      const expense = await Expense.create({ shop_id: req.shopId, ...clean(req.body) });
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC201, RES_MESSAGE.EM201, { expense });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async updateService(req: any) {
    try {
      const expense = await Expense.findOne({ where: { id: req.params.id, shop_id: req.shopId } });
      if (!expense) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, 'Expense not found');
      await expense.update(clean(req.body));
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM208, { expense });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async deleteService(req: any) {
    try {
      const n = await Expense.destroy({ where: { id: req.params.id, shop_id: req.shopId } });
      if (!n) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, 'Expense not found');
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, { deleted: true });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  /** Totals only (for the dashboard): period total + top categories. */
  async summaryService(req: any) {
    try {
      const where = filters({ ...req, query: { from: req.query.from, to: req.query.to } });
      const categories = await byCategory(where);
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, {
        total: r2(categories.reduce((s, c) => s + c.total, 0)),
        by_category: categories.slice(0, 6),
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }
}

export default new ExpenseService();
