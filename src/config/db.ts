import dotenv from 'dotenv';
dotenv.config();

import { Op } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import db_config from './index';

import Shop from '../models/Shop';
import User from '../models/User';
import Product from '../models/Product';
import Purchase from '../models/Purchase';
import Customer from '../models/Customer';
import Sale from '../models/Sale';
import SaleItem from '../models/SaleItem';
import Credit from '../models/Credit';
import PartialPayment from '../models/PartialPayment';
import Category from '../models/Category';
import Size from '../models/Size';
import ProductVariant from '../models/ProductVariant';
import ProductFile from '../models/ProductFile';
import Stitching from '../models/Stitching';
import SaleEdit from '../models/SaleEdit';
import Vendor from '../models/Vendor';
import VendorPurchase from '../models/VendorPurchase';
import VendorPayment from '../models/VendorPayment';
import Expense from '../models/Expense';

export const db = new Sequelize({
  dialect: 'mysql',
  host: db_config.DB.DB_HOST,
  port: db_config.DB.DB_PORT,
  database: db_config.DB.DB_NAME,
  username: db_config.DB.DB_USER,
  password: db_config.DB.DB_PASSWORD,
  logging: db_config.SERVER_MODE === 'DEV' ? console.log : false,
  ...(db_config.SERVER_MODE !== 'DEV' && {
    dialectOptions: {
      ssl: {
        require: true,
        rejectUnauthorized: false,
      },
    },
  }),
  pool: {
    max: 10,
    min: 0,
    acquire: 30000,
    idle: 10000,
  },
  models: [Shop, User, Product, ProductVariant, ProductFile, Purchase, Customer, Sale, SaleItem, Credit, PartialPayment, Category, Size, Stitching, SaleEdit, Vendor, VendorPurchase, VendorPayment, Expense],
});

// MySQL has no ILIKE. Our text columns use a case-sensitive collation (utf8mb4_bin),
// so Op.iLike searches compare with a case-insensitive one instead.
(db.getQueryInterface().queryGenerator as any).OperatorMap[Op.iLike] = 'COLLATE utf8mb4_unicode_ci LIKE';
