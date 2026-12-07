ALTER TABLE "PendingEmailSignup" ADD COLUMN "appleSignupHash" TEXT;
CREATE UNIQUE INDEX "PendingEmailSignup_appleSignupHash_key" ON "PendingEmailSignup"("appleSignupHash");

CREATE TABLE "AppleAuthNonce" (
    "hash" TEXT NOT NULL,
    "linkUserId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AppleAuthNonce_pkey" PRIMARY KEY ("hash")
);
CREATE INDEX "AppleAuthNonce_expiresAt_idx" ON "AppleAuthNonce"("expiresAt");

CREATE TABLE "AppleIdentity" (
    "subject" TEXT NOT NULL,
    "userId" TEXT,
    "refreshTokenCiphertext" TEXT NOT NULL,
    "signupTokenHash" TEXT,
    "signupExpiresAt" TIMESTAMP(3),
    CONSTRAINT "AppleIdentity_pkey" PRIMARY KEY ("subject"),
    CONSTRAINT "AppleIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AppleIdentity_userId_key" ON "AppleIdentity"("userId");
CREATE UNIQUE INDEX "AppleIdentity_signupTokenHash_key" ON "AppleIdentity"("signupTokenHash");
CREATE INDEX "AppleIdentity_signupExpiresAt_idx" ON "AppleIdentity"("signupExpiresAt");
