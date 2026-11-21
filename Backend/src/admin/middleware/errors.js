const requestErrors = {
  "entity.parse.failed": [400, "INVALID_JSON", "Request body must be valid JSON"],
  "entity.too.large": [413, "PAYLOAD_TOO_LARGE", "Request body is too large"],
  "encoding.unsupported": [415, "UNSUPPORTED_ENCODING", "Unsupported request encoding"],
  "charset.unsupported": [415, "UNSUPPORTED_CHARSET", "Unsupported request character set"],
  "request.aborted": [400, "REQUEST_ABORTED", "Request body was interrupted"],
  "request.size.invalid": [400, "INVALID_REQUEST_SIZE", "Request body size is invalid"],
};

export function handleError(error, _req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  const [status, code, message] = Object.hasOwn(requestErrors, error.type)
    ? requestErrors[error.type]
    : [500, "INTERNAL_ERROR", "Unexpected server error"];

  if (status === 500) {
    console.error("An unexpected Admin API error occurred");
  }

  return res.status(status).json({ error: { code, message } });
}
