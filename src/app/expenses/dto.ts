import { IsString, IsNumber, IsOptional, Min, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';

export class ExpenseDTO {
  @IsString() @MaxLength(60)
  category!: string;

  @IsOptional() @IsString() @MaxLength(150)
  title?: string;

  @IsNumber() @Type(() => Number) @Min(0.01)
  amount!: number;

  @IsOptional() @IsString()
  payment_method?: string;

  @IsString()
  date!: string;

  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string;

  @IsOptional() @IsString()
  receipt_url?: string;
}
