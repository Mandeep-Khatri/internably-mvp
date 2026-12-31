import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { CHAT_PHOTO_MAX_BASE64 } from '../chat-photo';

export class FindMessageRecipientsDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  groupId?: string;
}

export class ComposeDirectDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  peerId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  content?: string;
}

export class CreateChatGroupDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  title?: string;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(12)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(128, { each: true })
  recipientIds!: string[];
}

export class RespondToMessageRequestDto {
  @IsIn(['accept', 'decline', 'block'])
  action!: 'accept' | 'decline' | 'block';
}

export class RespondToChatInviteDto {
  @IsIn(['accept', 'decline'])
  action!: 'accept' | 'decline';
}

export class AddChatGroupMembersDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(12)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(128, { each: true })
  recipientIds!: string[];
}

export class UpdateChatGroupDto {
  @ValidateIf((_, title) => title !== undefined)
  @IsString()
  @MaxLength(80)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(CHAT_PHOTO_MAX_BASE64)
  imageBase64?: string | null;
}

export class GroupNotificationsDto {
  @IsBoolean()
  muted!: boolean;
}
