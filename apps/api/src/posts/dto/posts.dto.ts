import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreatePostDto {
  @IsString() content!: string;
  @IsOptional() @IsString() imageUrl?: string;
  @IsOptional() @IsString() groupId?: string;
}

export class UpdatePostDto {
  @IsOptional() @IsString() content?: string;
  @IsOptional() @IsString() imageUrl?: string;
}

export class CreateCommentDto {
  @IsString() content!: string;
}

export class ReactionListQuery {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  after?: string;
}

export class MyPostsQuery extends ReactionListQuery {}

export class MentionStudentsQuery {
  @IsOptional() @IsString() @MaxLength(64) q?: string;
  @IsOptional() @IsString() @MaxLength(128) groupId?: string;
}
