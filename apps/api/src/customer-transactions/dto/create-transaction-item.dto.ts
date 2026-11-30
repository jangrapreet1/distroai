import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  Matches,
  IsNumber,
  Min,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const UNICODE_TEXT_PATTERN = /^[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Cf}\p{Zs}\n\r]*$/u;

export class CreateTransactionItemDto {
  @ApiPropertyOptional({
    description: 'Catalog Product ID (optional for ad-hoc custom items)',
    example: 'clv1029384756',
  })
  @IsOptional()
  @IsString()
  productId?: string;

  @ApiPropertyOptional({
    description: 'Catalog Variant ID (optional for product variants)',
    example: 'clv1029384799',
  })
  @IsOptional()
  @IsString()
  variantId?: string;

  @ApiProperty({
    description: 'Item name/description supporting English and Hindi / Devanagari text',
    example: 'अलमारी के लिए पत्थर',
  })
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsNotEmpty({ message: 'Line item productName is required' })
  @MaxLength(255, { message: 'Item name must not exceed 255 characters' })
  @Matches(UNICODE_TEXT_PATTERN, {
    message: 'Item name contains invalid or unprintable characters',
  })
  productName!: string;

  @ApiProperty({
    description: 'Item quantity (strictly positive, >= 0.01)',
    example: 10.0,
  })
  @IsNumber({}, { message: 'Line item quantity must be a valid number' })
  @Type(() => Number)
  @Min(0.01, { message: 'Line item quantity must be greater than zero' })
  quantity!: number;

  @ApiProperty({
    description: 'Historical unit price snapshot (>= 0)',
    example: 450.0,
  })
  @IsNumber({}, { message: 'Line item unitPrice must be a valid number' })
  @Type(() => Number)
  @Min(0, { message: 'Line item unitPrice cannot be negative' })
  unitPrice!: number;

  @ApiPropertyOptional({
    description: 'Total line item amount (quantity * unitPrice)',
    example: 4500.0,
  })
  @IsOptional()
  @IsNumber({}, { message: 'Line item amount must be a valid number' })
  @Type(() => Number)
  @Min(0, { message: 'Line item amount cannot be negative' })
  amount?: number;

  @ApiPropertyOptional({
    description: 'Item measurement unit (e.g. PCS, BOX, KG, नग)',
    example: 'नग',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  unit?: string;
}
