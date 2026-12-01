// Raised by any repository when a value that must be unique already exists.
export class DuplicateError extends Error {
  constructor(field) {
    super(`Duplicate value for ${field}`);
    this.name = 'DuplicateError';
    this.field = field;
  }
}
