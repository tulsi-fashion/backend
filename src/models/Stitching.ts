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

// Shared list of measurement fields (inches). Keep in sync with frontend MEASUREMENT_FIELDS.
export const MEASUREMENT_KEYS = [
  'chest',
  'upper_bust',
  'waist',
  'hips',
  'armhole',
  'sleeve_width',
  'sleeve_length',
] as const;

/**
 * One stitching (tailoring) record = one piece sold with custom measurements.
 * A sale line with qty 2 and stitching enabled produces 2 rows (piece_no 1, 2).
 * Stored per customer so repeat customers get their past measurements suggested.
 */
@Table({ tableName: 'stitchings', timestamps: true, underscored: true })
export default class Stitching extends Model {
  @PrimaryKey
  @Default(uuidv4)
  @Column(DataType.UUID)
  id!: string;

  @Column({ type: DataType.UUID, allowNull: false })
  shop_id!: string;

  @Column({ type: DataType.UUID, allowNull: true })
  customer_id!: string | null;

  @Column({ type: DataType.UUID, allowNull: false })
  sale_id!: string;

  @Column({ type: DataType.STRING, allowNull: true })
  invoice_no!: string;

  @Column({ type: DataType.STRING, allowNull: true })
  barcode!: string;

  @Column({ type: DataType.STRING, allowNull: true })
  product_name!: string;

  @Column({ type: DataType.STRING, allowNull: true })
  size!: string;

  @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 1 })
  piece_no!: number;

  // Free-text label shown in suggestions, e.g. "Self", "Daughter". Falls back to product name.
  @Column({ type: DataType.STRING, allowNull: true })
  label!: string;

  @Column({ type: DataType.DECIMAL(5, 2), allowNull: true })
  chest!: number | null;

  @Column({ type: DataType.DECIMAL(5, 2), allowNull: true })
  upper_bust!: number | null;

  @Column({ type: DataType.DECIMAL(5, 2), allowNull: true })
  waist!: number | null;

  @Column({ type: DataType.DECIMAL(5, 2), allowNull: true })
  hips!: number | null;

  @Column({ type: DataType.DECIMAL(5, 2), allowNull: true })
  armhole!: number | null;

  @Column({ type: DataType.DECIMAL(5, 2), allowNull: true })
  sleeve_width!: number | null;

  @Column({ type: DataType.DECIMAL(5, 2), allowNull: true })
  sleeve_length!: number | null;

  @Column({ type: DataType.TEXT, allowNull: true })
  notes!: string;

  // Stitching charge for this piece (added to the bill)
  @Column({ type: DataType.DECIMAL(10, 2), allowNull: false, defaultValue: 0 })
  price!: number;

  @Column({ type: DataType.DATEONLY, allowNull: true })
  date!: string;

  @CreatedAt
  created_at!: Date;

  @UpdatedAt
  updated_at!: Date;
}
