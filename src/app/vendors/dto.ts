import { IsString, IsNumber, IsBoolean, IsOptional, IsArray, IsUUID, Min, MaxLength, Matches, ArrayMaxSize } from 'class-validator';
import { Type } from 'class-transformer';

const VENDOR_CODE = /^[A-Za-z0-9_-]{1,30}$/;
const VENDOR_CODE_MSG = 'Vendor code can only have letters, numbers, - and _ (max 30)';

export class CreateVendorDTO {
  @IsString() @MaxLength(100)
  name!: string;

  @IsString() @Matches(/^\d{10}$/, { message: 'Vendor mobile must be 10 digits' })
  phone!: string;

  // Left blank → next free V001, V002, …
  @IsOptional() @IsString() @Matches(VENDOR_CODE, { message: VENDOR_CODE_MSG })
  vendor_code?: string;
}

export class CreateVendorPurchaseDTO {
  @IsString() @IsUUID('4', { message: 'Select a vendor' })
  vendor_id!: string;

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

  // Accepted only so clients can echo it back; the service rejects any change (code is fixed once added)
  @IsOptional() @IsString()
  vendor_code?: string;

  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string;
}

export class VendorStatusDTO {
  @IsBoolean()
  is_active!: boolean;
}
