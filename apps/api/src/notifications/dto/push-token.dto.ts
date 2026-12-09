import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const EXPO_TOKEN = /^(?:ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]+\]$/;

export class RegisterPushTokenDto {
  @IsString()
  @MaxLength(512)
  @Matches(EXPO_TOKEN)
  token!: string;

  @IsString()
  @IsOptional()
  @MaxLength(32)
  platform?: string;
}

export class RemovePushTokenDto {
  @IsString()
  @MaxLength(512)
  @Matches(EXPO_TOKEN)
  token!: string;
}

