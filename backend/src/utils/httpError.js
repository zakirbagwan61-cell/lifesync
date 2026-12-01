// An error whose status, code, message and field messages are safe to send to the client.
export class HttpError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.fields = fields; // optional: { fieldName: message }
  }
}
