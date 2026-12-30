import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class FindMessageRecipientsDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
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
