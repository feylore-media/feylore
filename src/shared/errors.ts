export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number = 400,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super("NOT_FOUND", message, 404);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Forbidden") {
    super("FORBIDDEN", message, 403);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Unauthorized") {
    super("UNAUTHORIZED", message, 401);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super("VALIDATION_ERROR", message, 422, details);
  }
}

export class ConflictError extends AppError {
  constructor(message = "Conflict") {
    super("CONFLICT", message, 409);
  }
}

export class StorageReadOnlyError extends AppError {
  constructor(message = "Storage location is read-only") {
    super("STORAGE_READ_ONLY", message, 403);
  }
}

export class PathTraversalError extends AppError {
  constructor(message = "Invalid path") {
    super("PATH_TRAVERSAL", message, 400);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "Service is temporarily unavailable") {
    super("SERVICE_UNAVAILABLE", message, 503);
  }
}

export class ModuleDisabledError extends AppError {
  constructor(
    public readonly moduleId: string,
    message = "This module is currently disabled",
  ) {
    super("MODULE_DISABLED", message, 404, { moduleId });
  }
}
