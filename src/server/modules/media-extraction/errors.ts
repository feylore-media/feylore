export class ArchiveSafetyError extends Error {
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ArchiveSafetyError";
  }
}

export class PublicationCapabilityUnavailableError extends Error {
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PublicationCapabilityUnavailableError";
  }
}

export class IdentityReviewError extends Error {
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "IdentityReviewError";
  }
}
