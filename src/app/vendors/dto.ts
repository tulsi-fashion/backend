import { IsString, IsNumber, IsOptional, IsArray, Min, MaxLength, Matches, ArrayMaxSize } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateVendorPurchaseDTO {
  @IsString() @MaxLength(100)
  vendor_name!: string;

  @IsString() @Matches(/^\d{10}$/, { message: 'Vendor mobile must be 10 digits' })
  vendor_phone!: string;

  @IsString() @MaxLength(150)
  item_name!: string;

  @IsNumber() @Type(() => Number) @Min(1)
  qty!: number;

  // Total cost for the whole purchase (not per piece)
  @IsNumber() @Type(() => Number) @Min(0)
  total_cost!: number;

  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true })
  photo_urls?: string[];

  @IsString()
  date!: string;

  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string;

  // Paid at the time of purchase (rest becomes due)
  @IsOptional() @IsNumber() @Type(() => Number) @Min(0)
  amount_paid?: number;

  @IsOptional() @IsString()
  payment_method?: string;
}

export class VendorPaymentDTO {
  @IsNumber() @Type(() => Number) @Min(0.01)
  amount!: number;

  @IsOptional() @IsString() @MaxLength(1000)
  receipt_url?: string;

  // Pay a specific purchase (otherwise applied to oldest dues first)
  @IsOptional() @IsString()
  purchase_id?: string;

  @IsOptional() @IsString()
  payment_method?: string;

  @IsString()
  date!: string;

  @IsOptional() @IsString() @MaxLength(500)
  notes?: string;
}

export class UpdateVendorDTO {
  @IsOptional() @IsString() @MaxLength(100)
  name?: string;

  @IsOptional() @IsString() @Matches(/^\d{10}$/, { message: 'Vendor mobile must be 10 digits' })
  phone?: string;

  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string;
}
