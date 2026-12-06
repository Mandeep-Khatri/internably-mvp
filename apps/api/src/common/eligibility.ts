import { BadRequestException } from '@nestjs/common';

export function requireAdultConfirmation(ageConfirmed: unknown) {
  if (ageConfirmed === true) return;
  throw new BadRequestException({
    code: 'ADULT_CONFIRMATION_REQUIRED',
    message: 'Confirm that you are 18 years old or older to continue.',
  });
}
