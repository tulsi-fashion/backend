import {
  IsString,
  IsNumber,
  IsOptional,
  IsArray,
  IsBoolean,
  ValidateNested,
  Min,
  Max,
  MaxLength,
  ArrayMinSize,
} from 'class-validator';
import { Type } from 'class-transformer';

// One piece's measurements (inches). All optional — the UI requires at least one.
export class MeasurementInput {
  @IsOptional() @IsString() @MaxLength(60)
  label?: string;

  @IsOptional() @IsNumber() @Type(() => Number) @Min(0) @Max(200)
  chest?: number;

  @IsOptional() @IsNumber() @Type(() => Number) @Min(0) @Max(200)
  upper_bust?: number;

  @IsOptional() @IsNumber() @Type(() => Number) @Min(0) @Max(200)
  waist?: number;

  @IsOptional() @IsNumber() @Type(() => Number) @Min(0) @Max(200)
  hips?: number;

  @IsOptional() @IsNumber() @Type(() => Number) @Min(0) @Max(200)
  armhole?: number;

  @IsOptional() @IsNumber() @Type(() => Number) @Min(0) @Max(200)
  sleeve_width?: number;

  @IsOptional() @IsNumber() @Type(() => Number) @Min(0) @Max(200)
  sleeve_length?: number;

  @IsOptional() @IsString() @MaxLength(500)
  notes?: string;

  @IsOptional() @IsNumber() @Type(() => Number) @Min(0)
  price?: number;
}

export class SaleItemInput {
  @IsString()
  product_id!: string;

  @IsOptional()
  @IsString()
  variant_id?: string;

  @IsNumber()
  @Type(() => Number)
  @Min(1)
  qty!: number;

  @IsNumber()
  @Type(() => Number)
  price!: number;

  @IsOptional()
  @IsBoolean()
  stitching?: boolean;

  // One entry per piece (length should equal qty) when stitching is on
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MeasurementInput)
  measurements?: MeasurementInput[];
}

export class CreateSaleDTO {
  @IsOptional()
  @IsString()
  customer_id?: string;

  @IsString()
  customer_name!: string;

  @IsOptional()
  @IsString()
  customer_phone?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SaleItemInput)
  items!: SaleItemInput[];

  @IsNumber()
  @Type(() => Number)
  discount!: number;

  @IsNumber()
  @Type(() => Number)
  amount_paid!: number;

  @IsString()
  payment_method!: string;

  @IsString()
  date!: string;

  @IsOptional()
  @IsString()
  time?: string;
}

// One line of an edited bill. Existing lines carry sale_item_id (price/cost stay as billed);
// new lines carry variant_id (priced at the current selling price).
export class EditSaleItemInput {
  @IsOptional() @IsString()
  sale_item_id?: string;

  @IsOptional() @IsString()
  variant_id?: string;

  @IsNumber() @Type(() => Number) @Min(1)
  qty!: number;

  @IsOptional() @IsBoolean()
  stitching?: boolean;

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => MeasurementInput)
  measurements?: MeasurementInput[];
}

export class EditSaleDTO {
  // updated_at the client loaded — rejects the save if the bill changed meanwhile
  @IsString()
  expected_updated_at!: string;

  @IsArray() @ArrayMinSize(1, { message: 'A bill must have at least one item' })
  @ValidateNested({ each: true }) @Type(() => EditSaleItemInput)
  items!: EditSaleItemInput[];

  @IsNumber() @Type(() => Number) @Min(0)
  discount!: number;

  // Extra money taken now (only when the new total is above what was paid)
  @IsOptional() @IsNumber() @Type(() => Number) @Min(0)
  collect_amount?: number;

  @IsOptional() @IsString() @MaxLength(40)
  collect_method?: string;

  // How the overpayment is handed back (amount is computed by the server)
  @IsOptional() @IsString() @MaxLength(40)
  refund_method?: string;

  @IsOptional() @IsString() @MaxLength(500)
  reason?: string;
}
