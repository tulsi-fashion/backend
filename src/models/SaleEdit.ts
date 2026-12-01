import {
  Table,
  Column,
  Model,
  DataType,
  PrimaryKey,
  Default,
  CreatedAt,
  UpdatedAt,
} from 'sequelize-typescript';
import { v4 as uuidv4 } from 'uuid';

/**
 * Audit row written every time a bill is edited.
 * Holds before/after snapshots and the money that moved because of the edit.
 */
@Table({ tableName: 'sale_edits', timestamps: true, underscored: true })
export default class SaleEdit extends Model {
  @PrimaryKey
  @Default(uuidv4)
  @Column(DataType.UUID)
  id!: string;

  @Column({ type: DataType.UUID, allowNull: false })
  shop_id!: string;

  @Column({ type: DataType.UUID, allowNull: false })
  sale_id!: string;

  @Column({ type: DataType.STRING, allowNull: true })
  invoice_no!: string;

  @Column({ type: DataType.UUID, allowNull: true })
  edited_by!: string | null;

  @Column({ type: DataType.TEXT, allowNull: true })
  reason!: string | null;

  // Line changes: [{ name, size, from_qty, to_qty, price }]
  @Column({ type: DataType.JSONB, allowNull: false, defaultValue: [] })
  changes!: any[];

  // Full bill snapshots (totals + items) before and after the edit
  @Column({ type: DataType.JSONB, allowNull: false })
  before!: any;

  @Column({ type: DataType.JSONB, allowNull: false })
  after!: any;

  @Column({ type: DataType.DECIMAL(10, 2), allowNull: false })
  total_before!: number;

  @Column({ type: DataType.DECIMAL(10, 2), allowNull: false })
  total_after!: number;

  @Column({ type: DataType.DECIMAL(10, 2), allowNull: false })
  paid_before!: number;

  @Column({ type: DataType.DECIMAL(10, 2), allowNull: false })
  paid_after!: number;

  // Extra money taken from the customer during the edit
  @Column({ type: DataType.DECIMAL(10, 2), allowNull: false, defaultValue: 0 })
  collected!: number;

  @Column({ type: DataType.STRING, allowNull: true })
  collect_method!: string | null;

  // Money handed back to the customer because the new total is below what they paid
  @Column({ type: DataType.DECIMAL(10, 2), allowNull: false, defaultValue: 0 })
  refunded!: number;

  @Column({ type: DataType.STRING, allowNull: true })
  refund_method!: string | null;

  @CreatedAt
  created_at!: Date;

  @UpdatedAt
  updated_at!: Date;
}
