import {
  Table,
  Column,
  Model,
  DataType,
  PrimaryKey,
  Default,
  CreatedAt,
  UpdatedAt,
  Index,
} from 'sequelize-typescript';
import { v4 as uuidv4 } from 'uuid';

@Table({ tableName: 'customers', timestamps: true, underscored: true })
export default class Customer extends Model {
  @PrimaryKey
  @Default(uuidv4)
  @Column(DataType.UUID)
  id!: string;

  @Index({ name: 'customers_shop_customer_no_unique', unique: true })
  @Column({ type: DataType.UUID, allowNull: false })
  shop_id!: string;

  @Column({ type: DataType.STRING, allowNull: false })
  name!: string;

  @Column({ type: DataType.STRING, allowNull: false })
  phone!: string;

  @Column({ type: DataType.STRING(5), allowNull: false, defaultValue: '91' })
  phone_code!: string;

  @Column({ type: DataType.STRING, allowNull: true })
  email!: string;

  @Column({ type: DataType.STRING, allowNull: true })
  company!: string;

  @Column({ type: DataType.TEXT, allowNull: true })
  address!: string;

  @Column({ type: DataType.TEXT, allowNull: true })
  notes!: string;

  // Per-shop sequential customer number → "C172" in invoice numbers (INV-C172-0001)
  @Index({ name: 'customers_shop_customer_no_unique', unique: true })
  @Column({ type: DataType.INTEGER, allowNull: true })
  customer_no!: number | null;

  @CreatedAt
  created_at!: Date;

  @UpdatedAt
  updated_at!: Date;
}
