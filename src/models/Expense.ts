import { Table, Column, Model, DataType, PrimaryKey, Default, Index, CreatedAt, UpdatedAt } from 'sequelize-typescript';
import { v4 as uuidv4 } from 'uuid';

/** Shop running cost: electricity bill, rent, salary, etc. Expenses-module only. */
@Table({ tableName: 'expenses', timestamps: true, underscored: true })
export default class Expense extends Model {
  @PrimaryKey
  @Default(uuidv4)
  @Column(DataType.UUID)
  id!: string;

  @Index
  @Column({ type: DataType.UUID, allowNull: false })
  shop_id!: string;

  @Column({ type: DataType.STRING(60), allowNull: false })
  category!: string;

  @Column({ type: DataType.STRING, allowNull: true })
  title!: string | null;

  @Column({ type: DataType.DECIMAL(12, 2), allowNull: false })
  amount!: number;

  @Column({ type: DataType.STRING, allowNull: false, defaultValue: 'Cash' })
  payment_method!: string;

  @Column({ type: DataType.DATEONLY, allowNull: false })
  date!: string;

  @Column({ type: DataType.TEXT, allowNull: true })
  notes!: string | null;

  // Photo of the bill/receipt (public R2 URL)
  @Column({ type: DataType.TEXT, allowNull: true })
  receipt_url!: string | null;

  @CreatedAt
  created_at!: Date;

  @UpdatedAt
  updated_at!: Date;
}
