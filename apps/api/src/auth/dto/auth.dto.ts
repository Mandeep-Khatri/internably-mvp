import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @IsOptional()
  username?: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsOptional()
  @IsIn(['code'])
  verificationMethod?: 'code';

  @IsOptional()
  @IsBoolean()
  ageConfirmed?: boolean;
}

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;
}

export class RefreshDto {
  @IsString()
  refreshToken!: string;
}

export class ForgotPasswordDto {
  @IsEmail()
  @MaxLength(320)
  email!: string;
}

export class ResetPasswordDto {
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be a 6-digit number' })
  code!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;
}

export class LogoutDto {
  @IsString()
  refreshToken!: string;
}

export class VerifyEmailDto {
  @IsString()
  token!: string;
}

export class ResendVerificationDto {
  @IsEmail()
  @MaxLength(320)
  email!: string;
}

export class ResendVerificationCodeDto extends ResendVerificationDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  signupAttempt?: string;
}

export class VerifyEmailCodeDto extends ResendVerificationCodeDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be a 6-digit number' })
  code!: string;

  @IsOptional()
  @IsBoolean()
  ageConfirmed?: boolean;
}

export class GoogleAuthDto {
  @IsString()
  idToken!: string;

  @IsOptional()
  @IsBoolean()
  ageConfirmed?: boolean;
}
