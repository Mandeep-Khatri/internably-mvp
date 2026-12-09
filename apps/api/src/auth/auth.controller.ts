import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import {
  AppleAuthDto,
  AppleSignupDto,
  ForgotPasswordDto,
  GoogleAuthDto,
  LoginDto,
  LogoutDto,
  RefreshDto,
  RegisterDto,
  ResendVerificationCodeDto,
  ResendVerificationDto,
  ResetPasswordDto,
  VerifyEmailCodeDto,
  VerifyEmailDto,
  VerifyAppleSignupDto,
} from './dto/auth.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Post('google')
  google(@Body() dto: GoogleAuthDto) {
    return this.authService.googleAuth(dto.idToken, dto.ageConfirmed);
  }

  @Get('apple/status')
  appleStatus() {
    return this.authService.appleStatus();
  }

  @Post('apple/challenge')
  appleChallenge() {
    return this.authService.appleChallenge();
  }

  @Post('apple')
  appleLogin(@Body() dto: AppleAuthDto) {
    return this.authService.appleLogin(dto);
  }

  @Post('apple/signup')
  startAppleSignup(@Body() dto: AppleSignupDto) {
    return this.authService.startAppleSignup(dto);
  }

  @Post('apple/signup/verify')
  verifyAppleSignup(@Body() dto: VerifyAppleSignupDto) {
    return this.authService.verifyAppleSignup(dto);
  }

  @Get('apple/link')
  @UseGuards(JwtAuthGuard)
  appleLinkStatus(@CurrentUser() user: { sub: string }) {
    return this.authService.appleLinkStatus(user.sub);
  }

  @Post('apple/link/challenge')
  @UseGuards(JwtAuthGuard)
  appleLinkChallenge(@CurrentUser() user: { sub: string }) {
    return this.authService.appleChallenge(user.sub);
  }

  @Post('apple/link')
  @UseGuards(JwtAuthGuard)
  linkApple(@CurrentUser() user: { sub: string }, @Body() dto: AppleAuthDto) {
    return this.authService.linkApple(user.sub, dto);
  }

  @Get('verify-email')
  verifyEmail(@Query() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto.token);
  }

  @Post('verify-email-code')
  verifyEmailCode(@Body() dto: VerifyEmailCodeDto) {
    return this.authService.verifyEmailCode(dto.email, dto.code, dto.signupAttempt, dto.ageConfirmed);
  }

  @Post('resend-verification-code')
  resendVerificationCode(@Body() dto: ResendVerificationCodeDto) {
    return this.authService.resendVerificationCode(dto.email, dto.signupAttempt);
  }

  @Post('refresh')
  refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  logout(@CurrentUser() user: { sub: string; sid?: string }, @Body() dto: LogoutDto) {
    return this.authService.logout(user.sub, dto.refreshToken, user.sid);
  }

  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto.email);
  }

  @Post('resend-verification')
  resendVerification(@Body() dto: ResendVerificationDto) {
    return this.authService.resendVerificationEmail(dto.email);
  }

  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.email, dto.code, dto.newPassword);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: { sub: string }) {
    return this.authService.me(user.sub);
  }
}
