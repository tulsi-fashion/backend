import { Transaction, QueryTypes } from 'sequelize';
import Shop from '../models/Shop';
import Customer from '../models/Customer';
import Sale from '../models/Sale';

/**
 * Serialise numbering for a shop for the rest of the transaction.
 * Every caller that hands out customer_no or invoice numbers must take this lock first.
 */
export async function lockShopForNumbering(shopId: string, t: Transaction) {
  await Shop.findOne({ where: { id: shopId }, attributes: ['id'], lock: t.LOCK.UPDATE, transaction: t });
}

/** Ensure the customer has a per-shop customer_no (C1, C2, …). Caller must hold the shop lock. */
export async function ensureCustomerNo(customer: Customer, shopId: string, t: Transaction): Promise<number> {
  if (customer.customer_no) return customer.customer_no;
  const max = (await Customer.max('customer_no', { where: { shop_id: shopId }, transaction: t })) as number | null;
  const next = (Number(max) || 0) + 1;
  await customer.update({ customer_no: next }, { transaction: t });
  return next;
}

/**
 * INV-C{customer_no}-{nnnn}: nnnn is this customer's bill sequence (their 1st bill = 0001).
 * Walk-in bills (no customer) use C0 with a shop-wide sequence.
 * Caller must hold the shop lock. Skips forward if a number is already taken, so it's always unique.
 */
export async function nextInvoiceNo(shopId: string, customerNo: number, customerId: string | null, t: Transaction) {
  const prior = await Sale.count({ where: { shop_id: shopId, customer_id: customerId }, transaction: t });
  let seq = prior + 1;
  for (;;) {
    const candidate = `INV-C${customerNo}-${String(seq).padStart(4, '0')}`;
    const taken = await Sale.findOne({ where: { invoice_no: candidate }, attributes: ['id'], transaction: t });
    if (!taken) return candidate;
    seq++;
  }
}

/** One-time backfill: number existing customers per shop in creation order. Idempotent. */
export async function backfillCustomerNumbers(sequelize: any) {
  await sequelize.query(
    `WITH mx AS (
       SELECT shop_id, COALESCE(MAX(customer_no), 0) AS m FROM customers GROUP BY shop_id
     ), numbered AS (
       SELECT c.id, mx.m + ROW_NUMBER() OVER (PARTITION BY c.shop_id ORDER BY c.created_at, c.id) AS n
       FROM customers c JOIN mx ON mx.shop_id = c.shop_id
       WHERE c.customer_no IS NULL
     )
     UPDATE customers SET customer_no = numbered.n FROM numbered WHERE customers.id = numbered.id`,
    { type: QueryTypes.UPDATE }
  );
}
