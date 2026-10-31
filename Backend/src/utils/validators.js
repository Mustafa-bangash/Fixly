const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PHONE_REGEX = /^\+?[0-9]{10,15}$/; // TODO: confirm phone format with the team
const MIN_PASSWORD_LENGTH = 8;

export function validatePassword(password) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (Buffer.byteLength(password, "utf8") > 72) {
    return "Password must be at most 72 UTF-8 bytes";
  }
  return null;
}

export function validateSignupInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return ["Invalid signup input"];
  }
  const { fullName, email, phone, password } = input;
  const errors = [];
  if (typeof fullName !== "string" || fullName.trim().length < 2) errors.push("Full name is required");
  if (typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) errors.push("A valid email is required");
  if (typeof phone !== "string" || !PHONE_REGEX.test(phone.trim())) errors.push("A valid phone number is required");
  const passwordError = validatePassword(password);
  if (passwordError) errors.push(passwordError);
  return errors;
}
