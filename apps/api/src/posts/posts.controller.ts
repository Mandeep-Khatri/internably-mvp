import { Body, Controller, Delete, Get, Header, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { SetReactionDto } from '../common/reactions';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CreateCommentDto, CreatePostDto, MentionStudentsQuery, MyPostsQuery, ReactionListQuery, UpdatePostDto } from './dto/posts.dto';
import { PostsService } from './posts.service';

@Controller('posts')
@UseGuards(JwtAuthGuard)
export class PostsController {
  constructor(private readonly postsService: PostsService) {}

  @Get('feed')
  feed(@CurrentUser() user: { sub: string }) {
    return this.postsService.feed(user.sub);
  }

  @Get('mine')
  @Header('Cache-Control', 'private, no-store')
  mine(@CurrentUser() user: { sub: string }, @Query() query: MyPostsQuery) {
    return this.postsService.mine(user.sub, query.after);
  }

  @Get('mention-students')
  @Header('Cache-Control', 'private, no-store')
  mentionStudents(@CurrentUser() user: { sub: string }, @Query() query: MentionStudentsQuery) {
    return this.postsService.mentionStudents(user.sub, query);
  }

  @Post()
  create(@CurrentUser() user: { sub: string }, @Body() dto: CreatePostDto) {
    return this.postsService.create(user.sub, dto);
  }

  @Get(':id')
  byId(@Param('id') id: string, @CurrentUser() user: { sub: string }) {
    return this.postsService.getById(id, user.sub);
  }

  @Patch(':id')
  update(@Param('id') id: string, @CurrentUser() user: { sub: string }, @Body() dto: UpdatePostDto) {
    return this.postsService.update(id, user.sub, dto);
  }

  @Delete(':id')
  delete(@Param('id') id: string, @CurrentUser() user: { sub: string }) {
    return this.postsService.delete(id, user.sub);
  }

  @Post(':id/like')
  like(@Param('id') id: string, @CurrentUser() user: { sub: string }) {
    return this.postsService.like(id, user.sub);
  }

  @Delete(':id/like')
  unlike(@Param('id') id: string, @CurrentUser() user: { sub: string }) {
    return this.postsService.unlike(id, user.sub);
  }

  @Put(':id/reaction')
  reaction(@Param('id') id: string, @CurrentUser() user: { sub: string }, @Body() dto: SetReactionDto) {
    return this.postsService.react(id, user.sub, dto.kind);
  }

  @Get(':id/reactions')
  @Header('Cache-Control', 'private, no-store')
  reactions(@Param('id') id: string, @CurrentUser() user: { sub: string }, @Query() query: ReactionListQuery) {
    return this.postsService.reactions(id, user.sub, query.after);
  }

  @Put(':id/comments/:commentId/reaction')
  commentReaction(
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @CurrentUser() user: { sub: string },
    @Body() dto: SetReactionDto,
  ) {
    return this.postsService.reactToComment(id, commentId, user.sub, dto.kind);
  }

  @Get(':id/comments/:commentId/reactions')
  @Header('Cache-Control', 'private, no-store')
  commentReactions(
    @Param('id') id: string,
    @Param('commentId') commentId: string,
    @CurrentUser() user: { sub: string },
    @Query() query: ReactionListQuery,
  ) {
    return this.postsService.commentReactions(id, commentId, user.sub, query.after);
  }

  @Post(':id/comments')
  comment(@Param('id') id: string, @CurrentUser() user: { sub: string }, @Body() dto: CreateCommentDto) {
    return this.postsService.comment(id, user.sub, dto);
  }

  @Get(':id/comments')
  comments(@Param('id') id: string, @CurrentUser() user: { sub: string }) {
    return this.postsService.comments(id, user.sub);
  }
}
