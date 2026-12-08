export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

export function publicError(error) {
  return error instanceof AppError
    ? { status: error.status, error: { code: error.code, message: error.message } }
    : { status: 500, error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again later.' } };
}
