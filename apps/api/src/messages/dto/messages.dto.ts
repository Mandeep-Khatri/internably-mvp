import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { CHAT_PHOTO_MAX_BASE64 } from '../chat-photo';

export class CreateConversationDto {
  @IsString()
  @IsNotEmpty()
  peerId!: string;
}

export class SendMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  content?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  sharedPostId?: string;
}

export class EditMessageDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  content!: string;
}

export class MarkConversationReadDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  messageId!: string;
}

export class SendPhotoMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  content?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(CHAT_PHOTO_MAX_BASE64)
  imageBase64!: string;
}

export class SendGifMessageDto {
  @IsString()
  @Matches(/^[A-Za-z0-9]{1,64}$/)
  gifId!: string;
}
