import { Table, Column, Model, DataType, PrimaryKey, Default, Index, CreatedAt, UpdatedAt } from 'sequelize-typescript';
import { v4 as uuidv4 } from 'uuid';

/** Supplier we buy stock from. Auto-created (by phone) when a vendor purchase is recorded. */
@Table({ tableName: 'vendors', timestamps: true, underscored: true })
export default class Vendor extends Model {
  @PrimaryKey
  @Default(uuidv4)
  @Column(DataType.UUID)
  id!: string;

  @Index({ name: 'vendors_shop_phone_unique', unique: true })
  @Column({ type: DataType.UUID, allowNull: false })
  shop_id!: string;

  @Column({ type: DataType.STRING, allowNull: false })
  name!: string;

  @Index({ name: 'vendors_shop_phone_unique', unique: true })
  @Column({ type: DataType.STRING(15), allowNull: false })
  phone!: string;

  @Column({ type: DataType.TEXT, allowNull: true })
  notes!: string | null;

  @CreatedAt
  created_at!: Date;

  @UpdatedAt
  updated_at!: Date;
}
