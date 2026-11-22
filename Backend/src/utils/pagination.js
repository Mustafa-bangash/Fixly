import { AppError } from "./apperror.js";

export function positiveInteger(value, fallback, maximum, name) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
    throw new AppError(`${name} must be a positive integer`, 400);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number > maximum) {
    throw new AppError(`${name} must not exceed ${maximum}`, 400);
  }
  return number;
}
