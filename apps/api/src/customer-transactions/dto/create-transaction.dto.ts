import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  IsArray,
  ValidateNested,
  MaxLength,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CustomerTransactionType, PaymentMethod } from '../customer-transactions.calculation';
import { CreateTransactionItemDto, UNICODE_TEXT_PATTERN } from './create-transaction-item.dto';
import { IsIsoDateOnly } from './validators/is-iso-date-only.decorator';
import { IsValidTransactionAmount } from './validators/is-valid-transaction-amount.decorator';

export class CreateTransactionDto {
  @ApiProperty({
    description: 'Transaction date in strict ISO-8601 calendar format YYYY-MM-DD',
    example: '2026-08-01',
  })
  @IsNotEmpty({ message: 'Date is required' })
  @IsIsoDateOnly({ message: 'Date must be in YYYY-MM-DD format' })
  date!: string;

  @ApiProperty({
    description: 'Transaction type: SALE, RETURN, PAYMENT, or ADJUSTMENT',
    enum: CustomerTransactionType,
    example: CustomerTransactionType.SALE,
  })
  @IsNotEmpty({ message: 'Transaction type is required' })
  @IsEnum(CustomerTransactionType, {
    message: `Invalid transaction type. Must be one of: ${Object.values(CustomerTransactionType).join(', ')}`,
  })
  type!: CustomerTransactionType;

  @ApiProperty({
    description:
      'Transaction monetary amount. Must be >= 0.01 for SALE, RETURN, PAYMENT. Allows negative/zero for ADJUSTMENT.',
    example: 4500.0,
  })
  @IsValidTransactionAmount()
  amount!: number;

  @ApiPropertyOptional({
    description: 'Ad-hoc transaction description or Hindi particulars (e.g. अलमारी के लिए पत्थर)',
    example: 'अलमारी के लिए पत्थर',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: 'Description must not exceed 1,000 characters' })
  @Matches(UNICODE_TEXT_PATTERN, {
    message: 'Description contains invalid or unprintable characters',
  })
  description?: string;

  @ApiPropertyOptional({
    description: 'Payment method for PAYMENT transactions',
    enum: PaymentMethod,
    example: PaymentMethod.UPI,
  })
  @IsOptional()
  @IsEnum(PaymentMethod, {
    message: `Payment method must be one of: ${Object.values(PaymentMethod).join(', ')}`,
  })
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({
    description: 'External reference number (bill no, UPI txn id, cheque no)',
    example: 'बिल सं. १०४२',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  reference?: string;

  @ApiPropertyOptional({
    description: 'Internal accounting or delivery notes',
    example: 'Delivered via vehicle HR-16-AB-1234',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({
    description: 'Itemized line items (for SALE and RETURN)',
    type: [CreateTransactionItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTransactionItemDto)
  items?: CreateTransactionItemDto[];

  @ApiPropertyOptional({
    description: 'Target warehouse ID for inventory deductions (optional, defaults to org default warehouse)',
    example: 'clv1029384700',
  })
  @IsOptional()
  @IsString()
  warehouseId?: string;
}
