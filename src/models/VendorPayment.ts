import { Table, Column, Model, DataType, PrimaryKey, Default, Index, CreatedAt, UpdatedAt } from 'sequelize-typescript';
import { v4 as uuidv4 } from 'uuid';

/**
 * Money paid to a vendor. purchase_id is set when paid at the time of a purchase;
 * otherwise it's a general payment applied to the oldest unpaid purchases first.
 */
@Table({ tableName: 'vendor_payments', timestamps: true, underscored: true })
export default class VendorPayment extends Model {
  @PrimaryKey
  @Default(uuidv4)
  @Column(DataType.UUID)
  id!: string;

  @Column({ type: DataType.UUID, allowNull: false })
  shop_id!: string;

  @Index
  @Column({ type: DataType.UUID, allowNull: false })
  vendor_id!: string;

  @Column({ type: DataType.UUID, allowNull: true })
  purchase_id!: string | null;

  @Column({ type: DataType.DECIMAL(12, 2), allowNull: false })
  amount!: number;

  @Column({ type: DataType.STRING, allowNull: false, defaultValue: 'Cash' })
  payment_method!: string;

  @Column({ type: DataType.DATEONLY, allowNull: false })
  date!: string;

  @Column({ type: DataType.TEXT, allowNull: true })
  notes!: string | null;

  // Optional proof photo (UPI screenshot, cheque, receipt) — public R2 URL
  @Column({ type: DataType.TEXT, allowNull: true })
  receipt_url!: string | null;

  @CreatedAt
  created_at!: Date;

  @UpdatedAt
  updated_at!: Date;
}
