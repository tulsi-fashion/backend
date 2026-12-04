import { Table, Column, Model, DataType, PrimaryKey, Default, Index, CreatedAt, UpdatedAt } from 'sequelize-typescript';
import { v4 as uuidv4 } from 'uuid';

/** Supplier we buy stock from. Created from the Vendors page; purchases pick one by vendor_id. */
@Table({ tableName: 'vendors', timestamps: true, underscored: true })
export default class Vendor extends Model {
  @PrimaryKey
  @Default(uuidv4)
  @Column(DataType.UUID)
  id!: string;

  // Mobile is unique among non-deleted vendors only, so a deleted vendor's number can be added again
  @Index({ name: 'vendors_shop_phone_live_unique', unique: true, where: { is_deleted: false } })
  @Index({ name: 'vendors_shop_code_unique', unique: true })
  @Column({ type: DataType.UUID, allowNull: false })
  shop_id!: string;

  /**
   * Short per-shop code, e.g. V001 (auto-assigned when left blank).
   * Set once when the vendor is added — never changed afterwards, and never reused (deleted vendors keep theirs).
   * Nullable only for rows created before codes existed.
   */
  @Index({ name: 'vendors_shop_code_unique', unique: true })
  @Column({ type: DataType.STRING(30), allowNull: true })
  vendor_code!: string | null;

  @Column({ type: DataType.STRING, allowNull: false })
  name!: string;

  @Index({ name: 'vendors_shop_phone_live_unique', unique: true, where: { is_deleted: false } })
  @Column({ type: DataType.STRING(15), allowNull: false })
  phone!: string;

  @Column({ type: DataType.TEXT, allowNull: true })
  notes!: string | null;

  /** Inactive vendors stay in the list but can't be picked for new purchases. Can be switched back on. */
  @Column({ type: DataType.BOOLEAN, allowNull: false, defaultValue: true })
  is_active!: boolean;

  /** Soft delete — hidden everywhere and cannot be restored. Purchases/payments are kept in the DB. */
  @Column({ type: DataType.BOOLEAN, allowNull: false, defaultValue: false })
  is_deleted!: boolean;

  @Column({ type: DataType.DATE, allowNull: true })
  deleted_at!: Date | null;

  @CreatedAt
  created_at!: Date;

  @UpdatedAt
  updated_at!: Date;
}
