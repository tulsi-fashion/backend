import { DataType, Model } from 'sequelize-typescript';

/** JSON column options. MariaDB returns JSON columns as text, so parse on read when needed. */
export const jsonColumn = (name: string, defaultValue?: any) => ({
  type: DataType.JSON,
  allowNull: false,
  ...(defaultValue !== undefined && { defaultValue }),
  get(this: Model) {
    const value = this.getDataValue(name as any);
    return typeof value === 'string' ? JSON.parse(value) : value;
  },
});
