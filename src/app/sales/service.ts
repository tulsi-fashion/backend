import { Op } from 'sequelize';
import Handler from '../../common/handler';
import { RES_MESSAGE, RES_STATUS, STATUS_CODE } from '../../common/statusMessageCode';
import Sale from '../../models/Sale';
import SaleItem from '../../models/SaleItem';
import Product from '../../models/Product';
import ProductVariant from '../../models/ProductVariant';
import Size from '../../models/Size';
import Customer from '../../models/Customer';
import Credit from '../../models/Credit';
import PartialPayment from '../../models/PartialPayment';
import Stitching, { MEASUREMENT_KEYS } from '../../models/Stitching';
import SaleEdit from '../../models/SaleEdit';
import { db } from '../../config/db';
import { logger } from '../../utils/logger';
import { lockShopForNumbering, ensureCustomerNo, nextInvoiceNo } from '../../common/invoiceNumber';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import db_config from '../../config';

const r2Client = new S3Client({
  region: 'auto',
  endpoint: db_config.R2.R2_S3_API_URL,
  credentials: {
    accessKeyId: db_config.R2.R2_ACCESS_KEY_ID,
    secretAccessKey: db_config.R2.R2_SECRET_ACCESS_KEY,
  },
});

async function uploadInvoicePDF(buffer: Buffer, invoiceNo: string, shopId: string): Promise<string> {
  const key = `invoices/${shopId}/${invoiceNo}.pdf`;
  await r2Client.send(
    new PutObjectCommand({
      Bucket: db_config.R2.R2_PUBLIC_BUCKET_NAME,
      Key: key,
      Body: buffer,
      ContentType: 'application/pdf',
    })
  );
  return `${db_config.R2.R2_PUBLIC_URL}/${key}`;
}

function toMeasure(v: any): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function stitchPrice(m: any): number {
  const n = Number(m?.price);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function paymentStatusFor(paid: number, due: number): 'paid' | 'partial' | 'due' {
  if (due <= 0) return 'paid';
  return paid > 0 ? 'partial' : 'due';
}

/** Returns an error message if a stitching item's measurements are incomplete, else null. */
function validateStitching(item: any, productLabel: string): string | null {
  if (!item.stitching) return null;
  const list = Array.isArray(item.measurements) ? item.measurements : [];
  if (list.length < Number(item.qty)) {
    return `Stitching measurements missing for ${productLabel} — need ${item.qty} piece(s), got ${list.length}`;
  }
  for (let i = 0; i < Number(item.qty); i++) {
    if (!MEASUREMENT_KEYS.some(k => toMeasure(list[i]?.[k]) !== null)) {
      return `Enter at least one measurement for ${productLabel}, piece ${i + 1}`;
    }
  }
  return null;
}

class SaleService {
  async createSaleService(req: any) {
    const t = await db.transaction();
    try {
      const {
        customer_id,
        customer_name,
        customer_phone,
        items,
        discount,
        amount_paid,
        payment_method,
        date,
        time,
      } = req.body;
      const shopId = req.shopId;

      const variantIds = items.map((i: any) => i.variant_id || i.product_id);
      // Row-lock the variants so two counters can't sell the same last piece
      await ProductVariant.findAll({
        where: { id: variantIds, shop_id: shopId },
        attributes: ['id'],
        lock: t.LOCK.UPDATE,
        transaction: t,
      });
      const variants = await ProductVariant.findAll({
        where: { id: variantIds, shop_id: shopId, is_active: true, is_deleted: false },
        include: [
          { model: Product, as: 'product' },
          { model: Size, as: 'size_info', attributes: ['id', 'name'] },
        ],
        transaction: t,
      });

      const variantMap = new Map(variants.map((v) => [v.id, v]));

      // Total qty per variant across lines (same variant on two lines must not oversell)
      const qtyByVariant = new Map<string, number>();
      for (const item of items) {
        const vid = item.variant_id || item.product_id;
        qtyByVariant.set(vid, (qtyByVariant.get(vid) || 0) + Number(item.qty));
      }

      for (const item of items) {
        const variantId = item.variant_id || item.product_id;
        const variant = variantMap.get(variantId);
        if (!variant) {
          await t.rollback();
          return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, `Product variant ${variantId} not found`);
        }
        if (variant.stock < qtyByVariant.get(variantId)!) {
          await t.rollback();
          return Handler.Error(
            RES_STATUS.E2,
            STATUS_CODE.EC400,
            `Insufficient stock for ${variant.product?.name} (${variant.size_info?.name}). Available: ${variant.stock}`
          );
        }
        const stitchErr = validateStitching(item, `${variant.product?.name} (${variant.size_info?.name})`);
        if (stitchErr) {
          await t.rollback();
          return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC400, stitchErr);
        }
      }

      let subtotal = 0;
      let cogs = 0;
      let stitchingCharges = 0;

      for (const item of items) {
        const variantId = item.variant_id || item.product_id;
        const variant = variantMap.get(variantId)!;
        subtotal += Number(item.price) * Number(item.qty);
        const costPrice = variant.purchase_price ?? variant.product?.purchase_price ?? 0;
        cogs += Number(costPrice) * Number(item.qty);
        if (item.stitching) {
          for (const m of item.measurements.slice(0, Number(item.qty))) stitchingCharges += stitchPrice(m);
        }
      }
      subtotal += stitchingCharges;

      const discountAmt = round2(Number(discount) || 0);
      if (discountAmt < 0 || discountAmt > subtotal) {
        await t.rollback();
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC400, `Discount must be between 0 and the subtotal (${subtotal})`);
      }
      const total = round2(subtotal - discountAmt);
      // Paid can't be negative or more than the bill
      const amountPaid = round2(Math.min(Math.max(Number(amount_paid) || 0, 0), total));
      const amountDue = Math.max(0, total - amountPaid);
      const grossProfit = total - cogs;

      let paymentStatus: string;
      if (amountDue <= 0) {
        paymentStatus = 'paid';
      } else if (amountPaid > 0 && amountDue < total) {
        paymentStatus = 'partial';
      } else {
        paymentStatus = 'due';
      }

      // Serialise numbering for this shop until commit (customer_no + invoice_no)
      await lockShopForNumbering(shopId, t);

      let customer: Customer | null = null;
      if (customer_id) {
        customer = await Customer.findOne({ where: { id: customer_id, shop_id: shopId }, transaction: t });
      } else if (customer_name && customer_name.toLowerCase() !== 'walk-in' && customer_phone) {
        customer = await Customer.findOne({
          where: { phone: customer_phone, shop_id: shopId },
          transaction: t,
        });
        if (!customer) {
          customer = await Customer.create(
            { shop_id: shopId, name: customer_name, phone: customer_phone, phone_code: '91' },
            { transaction: t }
          );
        }
      }
      const customerId = customer?.id || null;
      const customerNo = customer ? await ensureCustomerNo(customer, shopId, t) : 0;
      const invoiceNo = await nextInvoiceNo(shopId, customerNo, customerId, t);

      const sale = await Sale.create(
        {
          shop_id: shopId,
          invoice_no: invoiceNo,
          customer_id: customerId,
          customer_name: customer_name || 'Walk-in',
          customer_phone: customer_phone || null,
          subtotal,
          discount: discountAmt,
          stitching_charges: stitchingCharges,
          total,
          amount_paid: amountPaid,
          amount_due: amountDue,
          cogs,
          gross_profit: grossProfit,
          payment_method: payment_method || 'cash',
          payment_status: paymentStatus,
          date,
          time: time || new Date().toTimeString().slice(0, 8),
        },
        { transaction: t }
      );

      const saleItems: SaleItem[] = [];
      const stitchingRows: Stitching[] = [];
      for (const item of items) {
        const variantId = item.variant_id || item.product_id;
        const variant = variantMap.get(variantId)!;
        const product = variant.product!;
        const costPrice = variant.purchase_price ?? product.purchase_price ?? 0;

        const saleItem = await SaleItem.create(
          {
            sale_id: sale.id,
            product_id: product.id,
            sku: product.sku,
            barcode: variant.barcode,
            name: product.name,
            size: variant.size_info?.name || '',
            qty: Number(item.qty),
            price: Number(item.price),
            cost: Number(costPrice),
            stitching: !!item.stitching,
          },
          { transaction: t }
        );
        saleItems.push(saleItem);

        if (item.stitching) {
          const rows = item.measurements.slice(0, Number(item.qty)).map((m: any, idx: number) => {
            const row: any = {
              shop_id: shopId,
              customer_id: customerId,
              sale_id: sale.id,
              invoice_no: invoiceNo,
              barcode: variant.barcode,
              product_name: product.name,
              size: variant.size_info?.name || '',
              piece_no: idx + 1,
              label: (m.label || '').trim() || product.name,
              notes: (m.notes || '').trim() || null,
              price: stitchPrice(m),
              date,
            };
            for (const k of MEASUREMENT_KEYS) row[k] = toMeasure(m[k]);
            return row;
          });
          stitchingRows.push(...(await Stitching.bulkCreate(rows, { transaction: t })));
        }

        // Keep the in-memory stock current so a second line for the same variant subtracts from it
        variant.stock = Number(variant.stock) - Number(item.qty);
        await ProductVariant.update(
          { stock: variant.stock },
          { where: { id: variant.id }, transaction: t }
        );
      }

      if (amountDue > 0) {
        await PartialPayment.create(
          {
            shop_id: shopId,
            sale_id: sale.id,
            customer_id: customerId,
            customer_name: customer_name || 'Walk-in',
            customer_phone: customer_phone || null,
            invoice_no: invoiceNo,
            bill_total: total,
            amount_paid: amountPaid,
            amount_due: amountDue,
            date,
            payment_method: payment_method || 'cash',
            status: 'open',
          },
          { transaction: t }
        );

        await Credit.create(
          {
            shop_id: shopId,
            customer_id: customerId,
            customer_name: customer_name || 'Walk-in',
            customer_phone: customer_phone || null,
            type: 'credit',
            amount: amountDue,
            reference: invoiceNo,
            notes: `Credit from invoice ${invoiceNo}`,
            date,
          },
          { transaction: t }
        );
      }

      await t.commit();

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC201, RES_MESSAGE.EM201, {
        sale: {
          ...sale.toJSON(),
          items: saleItems.map(si => si.toJSON()),
          stitchings: stitchingRows.map(s => s.toJSON()),
        },
      });
    } catch (error: any) {
      await t.rollback();
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async getAllSalesService(req: any) {
    try {
      const shopId = req.shopId;
      const { from, to, payment_status, customer_id, search, page = 1, limit = 50 } = req.query;

      const where: any = { shop_id: shopId };

      if (from && to) {
        where.date = { [Op.between]: [from, to] };
      } else if (from) {
        where.date = { [Op.gte]: from };
      } else if (to) {
        where.date = { [Op.lte]: to };
      }

      if (payment_status) {
        where.payment_status = payment_status;
      }

      if (customer_id) {
        where.customer_id = customer_id;
      }

      if (search) {
        const q = String(search).trim();
        where[Op.or] = [
          { invoice_no: { [Op.iLike]: `%${q}%` } },
          { customer_name: { [Op.iLike]: `%${q}%` } },
          { customer_phone: { [Op.iLike]: `%${q}%` } },
        ];
      }

      const offset = (Number(page) - 1) * Number(limit);

      const { count, rows: sales } = await Sale.findAndCountAll({
        where,
        // count bills, not bill × item join rows
        distinct: true,
        col: 'id',
        include: [
          { model: SaleItem },
          { model: Customer, attributes: ['id', 'name', 'phone'] },
        ],
        order: [['date', 'DESC'], ['created_at', 'DESC']],
        limit: Number(limit),
        offset,
      });

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, {
        sales,
        total: count,
        page: Number(page),
        totalPages: Math.ceil(count / Number(limit)),
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  /** Light lookup by invoice number — used when a POS receipt barcode is scanned. */
  async getSaleByInvoiceNoService(req: any) {
    try {
      const invoiceNo = String(req.params.invoice_no || '').trim().toUpperCase();
      if (!invoiceNo) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC400, 'Invoice number is required');

      const sale = await Sale.findOne({
        where: { shop_id: req.shopId, invoice_no: invoiceNo },
        attributes: ['id', 'invoice_no', 'customer_id', 'customer_name', 'customer_phone', 'date', 'total', 'amount_paid', 'amount_due', 'payment_status'],
      });
      if (!sale) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, `Bill ${invoiceNo} not found`);

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, { sale });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async getSaleByIdService(req: any) {
    try {
      const { id } = req.params;
      const shopId = req.shopId;

      const sale = await Sale.findOne({
        where: { id, shop_id: shopId },
        include: [
          { model: SaleItem },
          { model: Customer, attributes: ['id', 'name', 'phone', 'email', 'address'] },
          { model: Stitching, separate: true, order: [['product_name', 'ASC'], ['piece_no', 'ASC']] },
        ],
      });

      if (!sale) {
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, RES_MESSAGE.EM404);
      }

      // Payment history: partial-settlement credits tied to this invoice
      const [settlements, shop, edits] = await Promise.all([
        Credit.findAll({
          where: {
            shop_id: shopId,
            type: 'partial_settlement',
            reference: sale.invoice_no,
          },
          order: [['created_at', 'ASC']],
        }),
        (await import('../../models/Shop')).default.findOne({ where: { id: shopId } }),
        SaleEdit.findAll({
          where: { sale_id: sale.id, shop_id: shopId },
          attributes: { exclude: ['before', 'after'] },
          order: [['created_at', 'DESC']],
        }),
      ]);

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, {
        sale,
        shop,
        edits,
        settlements: settlements.map(s => ({
          id: s.id,
          amount: Number(s.amount),
          date: s.date,
          created_at: s.created_at,
          notes: s.notes,
        })),
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async getPublicSaleService(req: any) {
    try {
      const { invoice_no, customer_id } = req.params;
      if (!invoice_no || !customer_id) {
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC400, 'Missing invoice or customer identifier');
      }

      const sale = await Sale.findOne({
        where: { invoice_no, customer_id },
        include: [{ model: SaleItem }],
      });

      if (!sale) {
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, 'Invoice not found');
      }

      const Shop = (await import('../../models/Shop')).default;
      const [shop, settlements, edits] = await Promise.all([
        Shop.findOne({ where: { id: sale.shop_id } }),
        Credit.findAll({
          where: {
            shop_id: sale.shop_id,
            type: 'partial_settlement',
            reference: sale.invoice_no,
          },
          order: [['created_at', 'ASC']],
        }),
        // Revisions — the customer sees what changed and where the money went (no internal reason / staff)
        SaleEdit.findAll({
          where: { sale_id: sale.id, shop_id: sale.shop_id },
          attributes: [
            'id', 'created_at', 'changes', 'total_before', 'total_after', 'paid_before', 'paid_after',
            'collected', 'collect_method', 'refunded', 'refund_method',
          ],
          order: [['created_at', 'ASC']],
        }),
      ]);

      // Only expose fields that are safe to show on a public link
      const safeShop = shop ? {
        name: shop.name,
        logo_url: shop.logo_url,
        phone: shop.phone,
        phone_code: (shop as any).phone_code || '91',
        address: shop.address,
        gstin: shop.gstin,
      } : null;

      const safeSale = {
        id: sale.id,
        invoice_no: sale.invoice_no,
        customer_name: sale.customer_name,
        customer_phone: sale.customer_phone,
        subtotal: Number(sale.subtotal),
        discount: Number(sale.discount),
        stitching_charges: Number(sale.stitching_charges || 0),
        total: Number(sale.total),
        amount_paid: Number(sale.amount_paid),
        amount_due: Number(sale.amount_due),
        payment_method: sale.payment_method,
        payment_status: sale.payment_status,
        date: sale.date,
        time: sale.time,
        edit_count: Number(sale.edit_count || 0),
        items: ((sale as any).items || (sale as any).SaleItems || []).map((i: any) => ({
          name: i.name, sku: i.sku, size: i.size, qty: Number(i.qty), price: Number(i.price),
          stitching: !!i.stitching,
        })),
      };

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, {
        sale: safeSale,
        shop: safeShop,
        settlements: settlements.map(s => ({
          id: s.id,
          amount: Number(s.amount),
          date: s.date,
          created_at: s.created_at,
          notes: s.notes,
        })),
        edits: edits.map(e => ({
          id: e.id,
          created_at: e.created_at,
          changes: e.changes || [],
          total_before: Number(e.total_before),
          total_after: Number(e.total_after),
          paid_before: Number(e.paid_before),
          paid_after: Number(e.paid_after),
          collected: Number(e.collected),
          collect_method: e.collect_method,
          refunded: Number(e.refunded),
          refund_method: e.refund_method,
        })),
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  async uploadInvoicePdfService(req: any) {
    try {
      const { id } = req.params;
      const shopId = req.shopId;

      const sale = await Sale.findOne({ where: { id, shop_id: shopId } });
      if (!sale) {
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, RES_MESSAGE.EM404);
      }

      let pdfBuffer: Buffer | null = null;

      if (req.file && req.file.buffer) {
        pdfBuffer = req.file.buffer;
      } else if (req.body.pdf_base64) {
        pdfBuffer = Buffer.from(req.body.pdf_base64, 'base64');
      }

      if (!pdfBuffer) {
        return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC400, 'No PDF provided. Send file or pdf_base64');
      }

      const url = await uploadInvoicePDF(pdfBuffer, sale.invoice_no, shopId);
      await sale.update({ invoice_pdf_url: url });

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM208, {
        invoice_pdf_url: url,
        invoice_no: sale.invoice_no,
      });
    } catch (error: any) {
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  /** Bill + its lines resolved to current variants/stock + stitching pieces — everything the edit screen needs. */
  async getEditDataService(req: any) {
    try {
      const { id } = req.params;
      const shopId = req.shopId;

      const sale = await Sale.findOne({
        where: { id, shop_id: shopId },
        include: [
          { model: SaleItem },
          { model: Stitching, separate: true, order: [['piece_no', 'ASC'], ['created_at', 'ASC']] },
        ],
        order: [[{ model: SaleItem, as: 'items' }, 'created_at', 'ASC']],
      });
      if (!sale) return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC404, RES_MESSAGE.EM404);

      const items: SaleItem[] = (sale as any).items || [];
      const barcodes = items.map(i => i.barcode).filter(Boolean);
      const variants = barcodes.length
        ? await ProductVariant.findAll({
            where: { barcode: barcodes, shop_id: shopId },
            include: [{ model: Product, as: 'product', attributes: ['id', 'photo_url'] }],
          })
        : [];
      const byBarcode = new Map(variants.map(v => [v.barcode, v]));

      // Stitching rows aren't tied to a sale_item — hand them out per barcode in order
      const piecesByBarcode = new Map<string, Stitching[]>();
      for (const s of ((sale as any).stitchings || []) as Stitching[]) {
        const arr = piecesByBarcode.get(s.barcode) || [];
        arr.push(s);
        piecesByBarcode.set(s.barcode, arr);
      }

      const lines = items.map(i => {
        const v = i.barcode ? byBarcode.get(i.barcode) : undefined;
        const usable = !!v && v.is_active && !v.is_deleted;
        const pool = piecesByBarcode.get(i.barcode) || [];
        const pieces = i.stitching ? pool.splice(0, Number(i.qty)) : [];
        return {
          sale_item_id: i.id,
          variant_id: v?.id || null,
          product_id: i.product_id,
          sku: i.sku,
          barcode: i.barcode,
          name: i.name,
          size: i.size,
          qty: Number(i.qty),
          price: Number(i.price),
          cost: Number(i.cost),
          stitching: !!i.stitching,
          // Stock still on the shelf (the qty on this bill is already deducted)
          available_stock: usable ? Number(v!.stock) : 0,
          product_available: usable,
          photo_url: v?.photo_url || (v as any)?.product?.photo_url || null,
          measurements: pieces.map(s => {
            const m: any = { label: s.label, notes: s.notes, price: Number(s.price || 0) };
            for (const k of MEASUREMENT_KEYS) m[k] = s[k] != null ? Number(s[k]) : null;
            return m;
          }),
        };
      });

      const json: any = sale.toJSON();
      delete json.items;
      delete json.stitchings;

      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM200, { sale: json, lines });
    } catch (error: any) {
      logger.error('getEditDataService failed', error);
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }

  /**
   * Edit a bill: add / remove products, change qty, stitching, discount.
   * - Lines already on the bill keep their billed price & cost; new lines use today's selling price.
   * - Stock moves only by the difference (per variant), under row locks.
   * - Money: overpayment is refunded (refund_method required), extra can be collected now or left as due.
   * - Ledger (credits) is adjusted so its balance for the invoice always equals sale.amount_due.
   * - Every edit is written to sale_edits.
   */
  async editSaleService(req: any) {
    const t = await db.transaction();
    const fail = async (code: number, message: string) => {
      await t.rollback();
      return Handler.Error(RES_STATUS.E2, code, message);
    };
    try {
      const { id } = req.params;
      const shopId = req.shopId;
      const { expected_updated_at, items, discount, collect_amount, collect_method, refund_method, reason } = req.body;

      const sale = await Sale.findOne({ where: { id, shop_id: shopId }, lock: t.LOCK.UPDATE, transaction: t });
      if (!sale) return fail(STATUS_CODE.EC404, RES_MESSAGE.EM404);

      if (new Date(expected_updated_at).getTime() !== new Date(sale.updated_at).getTime()) {
        return fail(
          STATUS_CODE.EC409,
          'This bill was changed after you opened it (another edit or a payment). Reload and try again.'
        );
      }

      const oldItems = await SaleItem.findAll({ where: { sale_id: sale.id }, order: [['created_at', 'ASC']], transaction: t });
      const oldById = new Map(oldItems.map(i => [i.id, i]));
      // Plain copy of the bill as it was — the SaleItem instances get updated in place further down
      const oldSnap = oldItems.map(o => ({
        id: o.id, name: o.name, size: o.size, qty: Number(o.qty), price: Number(o.price), stitching: !!o.stitching,
      }));

      // ── Validate line references ──
      const seen = new Set<string>();
      for (const it of items) {
        if (it.sale_item_id) {
          if (!oldById.has(it.sale_item_id) || seen.has(it.sale_item_id)) return fail(STATUS_CODE.EC400, 'Invalid bill line');
          seen.add(it.sale_item_id);
        } else if (!it.variant_id) {
          return fail(STATUS_CODE.EC400, 'Each new line needs a product');
        }
      }

      // ── Lock every variant this edit can touch, then load them ──
      const oldBarcodes = oldItems.map(i => i.barcode).filter(Boolean);
      const newVariantIds = items.filter((i: any) => !i.sale_item_id).map((i: any) => i.variant_id);
      const or: any[] = [];
      if (oldBarcodes.length) or.push({ barcode: oldBarcodes });
      if (newVariantIds.length) or.push({ id: newVariantIds });
      let variants: ProductVariant[] = [];
      if (or.length) {
        const where = { shop_id: shopId, [Op.or]: or };
        await ProductVariant.findAll({ where, attributes: ['id'], lock: t.LOCK.UPDATE, transaction: t });
        variants = await ProductVariant.findAll({
          where,
          include: [
            { model: Product, as: 'product' },
            { model: Size, as: 'size_info', attributes: ['id', 'name'] },
          ],
          transaction: t,
        });
      }
      const byId = new Map(variants.map(v => [v.id, v]));
      const byBarcode = new Map(variants.map(v => [v.barcode, v]));

      // ── Resolve lines + per-variant stock delta (+ = more leaves the shelf) ──
      const delta = new Map<string, number>();
      const bump = (vid: string, n: number) => delta.set(vid, (delta.get(vid) || 0) + n);
      for (const o of oldItems) {
        const v = o.barcode ? byBarcode.get(o.barcode) : undefined;
        if (v) bump(v.id, -Number(o.qty));
      }

      type Line = {
        old: SaleItem | null; input: any; qty: number; price: number; cost: number;
        product_id: string; sku: string; barcode: string; name: string; size: string;
      };
      const lines: Line[] = [];
      for (const it of items) {
        const qty = Number(it.qty);
        let line: Line;
        if (it.sale_item_id) {
          const o = oldById.get(it.sale_item_id)!;
          const v = o.barcode ? byBarcode.get(o.barcode) : undefined;
          if (!v && qty > Number(o.qty)) {
            return fail(STATUS_CODE.EC400, `${o.name} (${o.size}) is no longer in your products — its quantity can't be increased`);
          }
          if (v) bump(v.id, qty);
          line = {
            old: o, input: it, qty, price: Number(o.price), cost: Number(o.cost),
            product_id: o.product_id, sku: o.sku, barcode: o.barcode, name: o.name, size: o.size,
          };
        } else {
          const v = byId.get(it.variant_id);
          if (!v || !v.is_active || v.is_deleted) return fail(STATUS_CODE.EC404, 'Product not found or inactive');
          bump(v.id, qty);
          line = {
            old: null, input: it, qty,
            price: Number(v.selling_price ?? v.product?.selling_price ?? 0),
            cost: Number(v.purchase_price ?? v.product?.purchase_price ?? 0),
            product_id: v.product_id, sku: v.product?.sku || '', barcode: v.barcode,
            name: v.product?.name || '', size: v.size_info?.name || '',
          };
        }
        const stitchErr = validateStitching(it, `${line.name} (${line.size})`);
        if (stitchErr) return fail(STATUS_CODE.EC400, stitchErr);
        lines.push(line);
      }

      for (const [vid, d] of delta) {
        if (d <= 0) continue;
        const v = byId.get(vid)!;
        if (!v.is_active || v.is_deleted) {
          return fail(STATUS_CODE.EC400, `${v.product?.name} (${v.size_info?.name}) is inactive — its quantity can't be increased`);
        }
        if (Number(v.stock) < d) {
          return fail(
            STATUS_CODE.EC400,
            `Not enough stock for ${v.product?.name} (${v.size_info?.name}). Extra needed: ${d}, available: ${v.stock}`
          );
        }
      }

      // ── Totals (server is the source of truth) ──
      let itemsTotal = 0;
      let cogs = 0;
      let stitchingCharges = 0;
      for (const l of lines) {
        itemsTotal += l.price * l.qty;
        cogs += l.cost * l.qty;
        if (l.input.stitching) {
          for (const m of l.input.measurements.slice(0, l.qty)) stitchingCharges += stitchPrice(m);
        }
      }
      const subtotal = round2(itemsTotal + stitchingCharges);
      const discountAmt = round2(Number(discount) || 0);
      if (discountAmt > subtotal) return fail(STATUS_CODE.EC400, `Discount can't be more than the subtotal (${subtotal})`);
      const total = round2(subtotal - discountAmt);
      cogs = round2(cogs);

      // ── Money ──
      const oldTotal = Number(sale.total);
      const oldPaid = Number(sale.amount_paid);
      const oldDue = Number(sale.amount_due);
      const refund = round2(Math.max(0, oldPaid - total));
      const dueAfterEdit = round2(Math.max(0, total - oldPaid));
      const collect = round2(Number(collect_amount) || 0);
      if (collect > dueAfterEdit) {
        return fail(STATUS_CODE.EC400, `Can't collect more than the balance of ${dueAfterEdit}`);
      }
      if (refund > 0 && !refund_method) {
        return fail(STATUS_CODE.EC400, 'Choose how the extra amount is returned to the customer');
      }
      const newPaid = round2(oldPaid - refund + collect);
      const newDue = round2(total - newPaid);
      const status = paymentStatusFor(newPaid, newDue);
      const editDate = new Date().toISOString().slice(0, 10);

      // ── Stock ──
      for (const [vid, d] of delta) {
        if (d === 0) continue;
        const v = byId.get(vid)!;
        await ProductVariant.update({ stock: Number(v.stock) - d }, { where: { id: vid }, transaction: t });
      }

      // ── Lines (update in place / create / delete) ──
      const keptIds = lines.filter(l => l.old).map(l => l.old!.id);
      await SaleItem.destroy({
        where: { sale_id: sale.id, ...(keptIds.length ? { id: { [Op.notIn]: keptIds } } : {}) },
        transaction: t,
      });
      for (const l of lines) {
        if (l.old) {
          await l.old.update({ qty: l.qty, stitching: !!l.input.stitching }, { transaction: t });
        } else {
          await SaleItem.create(
            {
              sale_id: sale.id, product_id: l.product_id, sku: l.sku, barcode: l.barcode, name: l.name,
              size: l.size, qty: l.qty, price: l.price, cost: l.cost, stitching: !!l.input.stitching,
            },
            { transaction: t }
          );
        }
      }

      // ── Stitching: rebuild from the submitted pieces ──
      await Stitching.destroy({ where: { sale_id: sale.id, shop_id: shopId }, transaction: t });
      const stitchRows: any[] = [];
      for (const l of lines) {
        if (!l.input.stitching) continue;
        l.input.measurements.slice(0, l.qty).forEach((m: any, idx: number) => {
          const row: any = {
            shop_id: shopId, customer_id: sale.customer_id || null, sale_id: sale.id, invoice_no: sale.invoice_no,
            barcode: l.barcode, product_name: l.name, size: l.size, piece_no: idx + 1,
            label: (m.label || '').trim() || l.name, notes: (m.notes || '').trim() || null,
            price: stitchPrice(m), date: sale.date,
          };
          for (const k of MEASUREMENT_KEYS) row[k] = toMeasure(m[k]);
          stitchRows.push(row);
        });
      }
      if (stitchRows.length) await Stitching.bulkCreate(stitchRows, { transaction: t });

      // ── Audit (written before ledger rows so the timeline sorts edit → collection) ──
      const changes: any[] = [];
      for (const o of oldSnap) {
        const l = lines.find(x => x.old?.id === o.id);
        const toQty = l ? l.qty : 0;
        const stitchChanged = !!l && !!l.input.stitching !== o.stitching;
        if (toQty !== o.qty || stitchChanged) {
          changes.push({
            name: o.name, size: o.size, price: o.price, from_qty: o.qty, to_qty: toQty,
            ...(stitchChanged ? { stitching: !!l!.input.stitching } : {}),
          });
        }
      }
      for (const l of lines.filter(x => !x.old)) {
        changes.push({ name: l.name, size: l.size, price: l.price, from_qty: 0, to_qty: l.qty, stitching: !!l.input.stitching });
      }
      const snap = (s: any, its: any[]) => ({
        subtotal: Number(s.subtotal), discount: Number(s.discount), stitching_charges: Number(s.stitching_charges || 0),
        total: Number(s.total), amount_paid: Number(s.amount_paid), amount_due: Number(s.amount_due),
        items: its,
      });
      const before = snap(sale, oldSnap.map(({ id: _id, ...rest }) => rest));
      const after = snap(
        { subtotal, discount: discountAmt, stitching_charges: stitchingCharges, total, amount_paid: newPaid, amount_due: newDue },
        lines.map(l => ({ name: l.name, size: l.size, qty: l.qty, price: l.price, stitching: !!l.input.stitching }))
      );

      await SaleEdit.create(
        {
          shop_id: shopId, sale_id: sale.id, invoice_no: sale.invoice_no, edited_by: req.userId || null,
          reason: (reason || '').trim() || null, changes, before, after,
          total_before: oldTotal, total_after: total, paid_before: oldPaid, paid_after: newPaid,
          collected: collect, collect_method: collect > 0 ? collect_method || 'Cash' : null,
          refunded: refund, refund_method: refund > 0 ? refund_method : null,
        },
        { transaction: t }
      );

      // ── Ledger: keep credits balance for this invoice == amount_due ──
      const who = {
        shop_id: shopId,
        customer_id: sale.customer_id || null,
        customer_name: sale.customer_name || 'Walk-in',
        customer_phone: sale.customer_phone || null,
        reference: sale.invoice_no,
        date: editDate,
      };
      const ledgerDelta = round2(dueAfterEdit - oldDue);
      if (ledgerDelta > 0) {
        await Credit.create(
          { ...who, type: 'credit', amount: ledgerDelta, notes: `Bill ${sale.invoice_no} edited — due increased` },
          { transaction: t }
        );
      } else if (ledgerDelta < 0) {
        await Credit.create(
          { ...who, type: 'adjustment', amount: -ledgerDelta, notes: `Bill ${sale.invoice_no} edited — due reduced` },
          { transaction: t }
        );
      }
      if (collect > 0) {
        await Credit.create(
          {
            ...who, type: 'partial_settlement', amount: collect,
            notes: `Collected while editing bill ${sale.invoice_no} (${collect_method || 'Cash'})`,
          },
          { transaction: t }
        );
      }

      // ── Dues row ──
      const pp = await PartialPayment.findOne({ where: { sale_id: sale.id, shop_id: shopId }, transaction: t });
      if (pp) {
        await pp.update(
          {
            bill_total: total, amount_paid: newPaid, amount_due: newDue,
            status: newDue > 0 ? 'open' : 'settled',
            ...(collect > 0 ? { payment_method: collect_method || 'Cash' } : {}),
          },
          { transaction: t }
        );
      } else if (newDue > 0) {
        await PartialPayment.create(
          {
            shop_id: shopId, sale_id: sale.id, customer_id: who.customer_id, customer_name: who.customer_name,
            customer_phone: who.customer_phone, invoice_no: sale.invoice_no, bill_total: total,
            amount_paid: newPaid, amount_due: newDue, date: sale.date,
            payment_method: sale.payment_method || 'cash', status: 'open',
          },
          { transaction: t }
        );
      }

      await sale.update(
        {
          subtotal, discount: discountAmt, stitching_charges: round2(stitchingCharges), total,
          amount_paid: newPaid, amount_due: newDue, cogs, gross_profit: round2(total - cogs),
          payment_status: status,
          invoice_pdf_url: null, // stale — regenerated on demand
          edit_count: Number(sale.edit_count || 0) + 1,
        },
        { transaction: t }
      );

      await t.commit();

      const updatedSale = await Sale.findOne({ where: { id: sale.id }, include: [{ model: SaleItem }] });
      return Handler.Success(RES_STATUS.E1, STATUS_CODE.EC200, RES_MESSAGE.EM208, {
        sale: updatedSale,
        refunded: refund,
        collected: collect,
      });
    } catch (error: any) {
      logger.error('editSaleService failed', error);
      try { await t.rollback(); } catch { /* transaction already finished */ }
      return Handler.Error(RES_STATUS.E2, STATUS_CODE.EC500, RES_MESSAGE.EM500);
    }
  }
}

export default new SaleService();
