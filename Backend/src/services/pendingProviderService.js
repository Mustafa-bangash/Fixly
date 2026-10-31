import { createHash, randomBytes, randomInt } from "node:crypto";
import bcrypt from "bcrypt";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { validateSignupInput, validatePassword } from "../utils/validators.js";
import { sendVerificationEmail } from "./emailService.js";

const DAY = 24 * 60 * 60 * 1000;
const FIVE_MINUTES = 5 * 60 * 1000;
const secret = () => randomBytes(32).toString("hex");
const digest = value => createHash("sha256").update(value).digest("hex");
const validSecret = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const invalid = () => new AppError("Invalid or expired pending registration challenge", 400);
export const recoveryResponse = { message: "If an eligible pending registration exists, recovery instructions will be emailed if permitted." };

// Every mutation locks the same row; attempts, resend limits and consumption
// therefore remain serial even across multiple API workers.
async function locked(where, operation) {
  return prisma.$transaction(async tx => {
    const found = await tx.pendingProviderRegistration.findUnique({ where });
    if (!found) throw invalid();
    await tx.$queryRaw`SELECT id FROM "PendingProviderRegistration" WHERE id = ${found.id} FOR UPDATE`;
    const row = await tx.pendingProviderRegistration.findUnique({ where: { id: found.id } });
    if (!row || row.expiresAt <= new Date()) throw invalid();
    return operation(tx, row);
  });
}
function sessionWhere(token) {
  if (!validSecret(token)) throw invalid();
  return { challengeHash: digest(token) };
}
function checkSession(row, token) {
  if (row.challengeHash !== digest(token)) throw invalid();
}
async function issue(tx, row, recovery = false) {
  const now = Date.now();
  if (row.lastSentAt && now - row.lastSentAt.getTime() < 60000) throw new AppError("Please wait before requesting another code", 429);
  const requestTimes = row.requestTimes.filter(time => time.getTime() > now - 3600000);
  if (requestTimes.length >= 5) throw new AppError("Too many verification code requests", 429);
  const otp = randomInt(100000, 1000000).toString();
  const recoveryToken = recovery ? secret() : null;
  await tx.pendingProviderRegistration.update({ where: { id: row.id }, data: {
    codeHash: await bcrypt.hash(otp, 10), otpExpiresAt: new Date(now + FIVE_MINUTES), attemptCount: 0,
    lastSentAt: new Date(now), requestTimes: [...requestTimes, new Date(now)],
    recoveryHash: recoveryToken ? digest(recoveryToken) : null,
    recoveryExpiresAt: recoveryToken ? new Date(now + FIVE_MINUTES) : null,
  } });
  return { email: row.email, otp, recoveryToken };
}
async function deliver(mail) {
  try {
    await sendVerificationEmail(mail.email, mail.otp, mail.recoveryToken);
    return true;
  } catch {
    console.error("Pending provider verification email delivery failed");
    return false;
  }
}

export async function signupPendingProvider(input) {
  if (validateSignupInput(input).length) throw new AppError("Invalid input", 400);
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.trim();
  if (await prisma.user.findFirst({ where: { OR: [{ email }, { phone }] }, select: { id: true } })) {
    throw new AppError("Email or phone number is already registered", 409);
  }
  const token = secret();
  const passwordHash = await bcrypt.hash(input.password, 10);
  const expiresAt = new Date(Date.now() + DAY);
  const mail = await prisma.$transaction(async tx => {
    // Expired pending data never reserves an email indefinitely. No User is deleted.
    await tx.pendingProviderRegistration.deleteMany({ where: { email, expiresAt: { lte: new Date() } } });
    const row = await tx.pendingProviderRegistration.create({ data: {
      email, phone, fullName: input.fullName.trim(), passwordHash,
      challengeHash: digest(token), expiresAt,
    } });
    return issue(tx, row);
  });
  const deliverySucceeded = await deliver(mail);
  return { token, deliverySucceeded, pending: true, expiresAt };
}

export async function resumePendingProvider(token) {
  return locked(sessionWhere(token), async (_tx, row) => {
    checkSession(row, token);
    return { pending: true, expiresAt: row.expiresAt };
  });
}
export async function resendPendingProvider(token) {
  const mail = await locked(sessionWhere(token), (tx, row) => {
    checkSession(row, token);
    return issue(tx, row);
  });
  if (!await deliver(mail)) throw new AppError("Unable to send verification email. Please try again later.", 503);
  return { message: "Verification code sent" };
}
export async function recoverPendingProvider(email) {
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new AppError("Valid email is required", 400);
  let mail;
  try {
    mail = await locked({ email: email.trim().toLowerCase() }, (tx, row) => issue(tx, row, true));
  } catch (error) {
    if (!(error instanceof AppError) || ![400, 429].includes(error.status)) throw error;
    return recoveryResponse;
  }
  await deliver(mail);
  return recoveryResponse;
}
export async function redeemPendingProvider(input = {}) {
  const { recoveryToken, newPassword } = input ?? {};
  if (!validSecret(recoveryToken)) throw invalid();
  const passwordError = validatePassword(newPassword);
  if (passwordError) throw new AppError(passwordError, 400);
  const token = secret();
  const passwordHash = await bcrypt.hash(newPassword, 10);
  const result = await locked({ recoveryHash: digest(recoveryToken) }, async (tx, row) => {
    // Recheck after locking in case another browser redeemed the same secret.
    if (row.recoveryHash !== digest(recoveryToken) || !row.recoveryExpiresAt || row.recoveryExpiresAt <= new Date()) throw invalid();
    await tx.pendingProviderRegistration.update({ where: { id: row.id }, data: {
      challengeHash: digest(token), passwordHash, recoveryHash: null, recoveryExpiresAt: null,
    } });
    return { pending: true, expiresAt: row.expiresAt };
  });
  return { ...result, token };
}
export async function verifyPendingProvider(token, otp) {
  if (typeof otp !== "string" || !/^\d{6}$/.test(otp)) throw new AppError("Invalid verification code", 400);
  const result = await locked(sessionWhere(token), async (tx, row) => {
    checkSession(row, token);
    if (!row.codeHash || !row.otpExpiresAt || row.otpExpiresAt <= new Date()) throw new AppError("Verification code has expired", 400);
    if (row.attemptCount >= 5) throw new AppError("Too many incorrect attempts. Request a new code.", 429);
    await tx.pendingProviderRegistration.update({ where: { id: row.id }, data: { attemptCount: { increment: 1 } } });
    // Return failures so the attempt increment commits instead of rolling back.
    if (!await bcrypt.compare(otp, row.codeHash)) return false;
    if (row.expiresAt <= new Date() || row.otpExpiresAt <= new Date()) return false;
    await tx.user.create({ data: {
      role: "PROVIDER", fullName: row.fullName, email: row.email, phone: row.phone,
      passwordHash: row.passwordHash, isVerified: true,
      providerProfile: { create: { isVerified: false } },
    } });
    await tx.pendingProviderRegistration.delete({ where: { id: row.id } });
    return true;
  });
  if (!result) throw new AppError("Invalid verification code", 400);
  return { message: "Email verified successfully" };
}
