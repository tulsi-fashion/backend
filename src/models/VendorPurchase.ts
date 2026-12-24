import { Table, Column, Model, DataType, PrimaryKey, Default, Index, CreatedAt, UpdatedAt } from 'sequelize-typescript';
import { v4 as uuidv4 } from 'uuid';
import { jsonColumn } from '../common/jsonColumn';

/** One purchase from a vendor (e.g. "Plazo pair" × 20 @ ₹150). Vendor-module only — not linked to products/stock. */
@Table({ tableName: 'vendor_purchases', timestamps: true, underscored: true })
export default class VendorPurchase extends Model {
  @PrimaryKey
  @Default(uuidv4)
  @Column(DataType.UUID)
  id!: string;

  @Column({ type: DataType.UUID, allowNull: false })
  shop_id!: string;

  @Index
  @Column({ type: DataType.UUID, allowNull: false })
  vendor_id!: string;

  @Column({ type: DataType.STRING, allowNull: false })
  item_name!: string;

  @Column({ type: DataType.INTEGER, allowNull: false })
  qty!: number;

  @Column({ type: DataType.DECIMAL(10, 2), allowNull: false })
  unit_cost!: number;

  @Column({ type: DataType.DECIMAL(12, 2), allowNull: false })
  total_cost!: number;

  // Design photos (public R2 URLs)
  @Column(jsonColumn('photo_urls', []))
  photo_urls!: string[];

  @Column({ type: DataType.DATEONLY, allowNull: false })
  date!: string;

  @Column({ type: DataType.TEXT, allowNull: true })
  notes!: string | null;

  @CreatedAt
  created_at!: Date;

  @UpdatedAt
  updated_at!: Date;
}
