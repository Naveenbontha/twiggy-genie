export type ErrorCode =
  | "VALIDATION_ERROR" | "UNAUTHORIZED" | "INVALID_CREDENTIALS" | "ACCOUNT_LOCKED" | "EMAIL_TAKEN" | "UNKNOWN_CITY"
  | "RESTAURANT_NOT_FOUND" | "DISH_NOT_FOUND" | "ORDER_NOT_FOUND"
  | "ALLERGEN_VIOLATION" | "DIET_VIOLATION" | "RESTAURANT_CLOSED" | "DISH_UNAVAILABLE" | "OUT_OF_DELIVERY_AREA"
  | "DIFFERENT_RESTAURANT" | "QUANTITY_LIMIT" | "NOT_IN_CART" | "CART_EMPTY"
  | "INVALID_CONFIRMATION" | "CONFIRMATION_EXPIRED" | "CONFIRMATION_USED" | "CART_CHANGED"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED" | "NOT_CANCELLABLE";

const STATUS: Partial<Record<ErrorCode, number>> = {
  VALIDATION_ERROR: 400, UNKNOWN_CITY: 400, UNAUTHORIZED: 401, INVALID_CREDENTIALS: 401, ACCOUNT_LOCKED: 429,
  RESTAURANT_NOT_FOUND: 404, DISH_NOT_FOUND: 404, ORDER_NOT_FOUND: 404, NOT_IN_CART: 404,
  ALLERGEN_VIOLATION: 422, DIET_VIOLATION: 422, OUT_OF_DELIVERY_AREA: 422, QUANTITY_LIMIT: 422,
};

/** A rule the caller broke. Safe to show to users and to the model. */
export class AppError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details: Record<string, unknown> = {}) {
    super(message);
    this.name = "AppError";
  }
  get httpStatus() { return STATUS[this.code] ?? 409; }
  toJSON() { return { error: { code: this.code, message: this.message, details: this.details } }; }
}
