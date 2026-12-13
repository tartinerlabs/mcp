type ErrorKind =
  | "invalid_input"
  | "auth"
  | "permission"
  | "quota"
  | "not_found"
  | "unavailable"
  | "network"
  | "unexpected";

/** Thrown when no usable App Store Connect key was given. */
export class CredentialsError extends Error {
  override name = "CredentialsError";
}

/** Thrown for a non-2xx response from App Store Connect, carrying its JSON:API error body if any. */
export class AscApiError extends Error {
  override name = "AscApiError";
  readonly status: number;
  readonly data: unknown;

  constructor(status: number, data: unknown) {
    super(`App Store Connect request failed with HTTP ${status}`);
    this.status = status;
    this.data = data;
  }
}

/** Thrown when fetch rejects, which may be a bare TypeError without a code. */
export class NetworkError extends Error {
  override name = "NetworkError";
}

/** Thrown when App Store Connect answers with a shape we cannot interpret. */
export class UnexpectedResponseError extends Error {
  override name = "UnexpectedResponseError";
}

/** Thrown when what a command needs does not exist, such as a reply to delete. */
export class NotFoundError extends Error {
  override name = "NotFoundError";
}

/** Thrown when a version or app info is in a state that no longer accepts the change. */
export class NotEditableError extends Error {
  override name = "NotEditableError";
}

/** Thrown when the input names something App Store Connect would reject, such as a file of an unknown size. */
export class InvalidInputError extends Error {
  override name = "InvalidInputError";
}

/** Thrown when an upload or another multi-step write stops partway; its message says what was already done and its cause why it stopped. */
export class UploadIncompleteError extends Error {
  override name = "UploadIncompleteError";
}

/** Thrown when the key or its role cannot do what a command needs, such as an individual key asking for sales reports; its message says what is needed. */
export class PermissionError extends Error {
  override name = "PermissionError";
}

/** Thrown when `builds wait` gives up before the build finishes processing. */
export class WaitTimeoutError extends Error {
  override name = "WaitTimeoutError";
}

/** Thrown when App Store Connect refuses a Provisioning request (certificates, profiles, bundle IDs, devices), which individual keys cannot make. */
export class TeamKeyRequiredError extends Error {
  override name = "TeamKeyRequiredError";
  readonly detail: string | undefined;

  constructor(cause: AscApiError) {
    super(
      "App Store Connect refused access to certificates, profiles, bundle IDs and devices. These need a team API key (one with an issuer ID) whose role may use Certificates, Identifiers & Profiles; individual API keys cannot use them.",
    );
    this.detail = inspect(cause.data).detail;
  }
}

/** Thrown when a local tool such as git or macOS `security` fails; its message names the step and never carries a secret. */
export class LocalCommandError extends Error {
  override name = "LocalCommandError";
}

interface ClassifiedError {
  kind: ErrorKind;
  message: string;
  status?: number;
  reason?: string;
}

const NETWORK_CODES = new Set([
  "ECONNRESET",
  "ENOTFOUND",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

const MAX_APPLE_MESSAGE = 300;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * The first error of an Apple JSON:API body: `{ errors: [{ status, code,
 * title, detail, meta }] }`. A 409 such as "cannot be reviewed, please check
 * associated errors" keeps its reasons in `meta.associatedErrors`, an object
 * mapping a path to an array of errors; their details are collected,
 * without repeats, as `associated`.
 */
function inspect(data: unknown): {
  code?: string;
  detail?: string;
  associated?: string[];
} {
  const first =
    isRecord(data) && Array.isArray(data.errors) ? data.errors[0] : undefined;
  if (!isRecord(first)) return {};
  const detail = str(first.detail) ?? str(first.title);
  const associated = new Set<string>();
  const groups =
    isRecord(first.meta) && isRecord(first.meta.associatedErrors)
      ? Object.values(first.meta.associatedErrors)
      : [];
  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    for (const item of group) {
      if (!isRecord(item)) continue;
      const text = str(item.detail) ?? str(item.title) ?? str(item.code);
      if (text && text !== detail) associated.add(text);
    }
  }
  return {
    code: str(first.code),
    detail,
    associated: associated.size > 0 ? [...associated] : undefined,
  };
}

/** Apple's message, and its associated errors' details, each part cut to MAX_APPLE_MESSAGE. */
function appleDetail(
  detail: string | undefined,
  associated?: string[],
): string {
  const said = detail
    ? ` App Store Connect said: "${detail.slice(0, MAX_APPLE_MESSAGE)}"`
    : "";
  if (!associated) return said;
  const reasons = associated.join("; ");
  const cut =
    reasons.length > MAX_APPLE_MESSAGE
      ? `${reasons.slice(0, MAX_APPLE_MESSAGE)}...`
      : reasons;
  return `${said} Associated errors: ${cut}`;
}

/** Apple's codes are hierarchical (`PARAMETER_ERROR.INVALID`), so match by prefix. */
function hasPrefix(code: string | undefined, prefix: string): boolean {
  return code === prefix || code?.startsWith(`${prefix}.`) === true;
}

/** The first network error code on the error or in its cause chain. */
function networkCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && isRecord(current); depth++) {
    const code = str(current.code);
    if (code && NETWORK_CODES.has(code)) return code;
    current = current.cause;
  }
  return undefined;
}

/** Classify any error thrown while talking to App Store Connect into an actionable, non-sensitive message. */
export function classifyError(error: unknown): ClassifiedError {
  if (error instanceof UploadIncompleteError) {
    const cause = classifyError(error.cause);
    return { ...cause, message: `${cause.message} ${error.message}` };
  }
  if (error instanceof CredentialsError) {
    return { kind: "auth", message: error.message };
  }
  if (error instanceof UnexpectedResponseError) {
    return { kind: "unexpected", message: error.message };
  }
  if (error instanceof NotFoundError) {
    return { kind: "not_found", message: error.message };
  }
  if (error instanceof PermissionError) {
    return { kind: "permission", message: error.message };
  }
  if (error instanceof NotEditableError || error instanceof InvalidInputError) {
    return { kind: "invalid_input", message: error.message };
  }
  if (error instanceof TeamKeyRequiredError) {
    return {
      kind: "permission",
      status: 403,
      message: `${error.message}${appleDetail(error.detail)}`,
    };
  }
  if (error instanceof LocalCommandError) {
    return { kind: "unavailable", message: error.message };
  }
  if (error instanceof WaitTimeoutError) {
    return { kind: "unavailable", message: error.message };
  }
  if (error instanceof Error && error.name === "TimeoutError") {
    return {
      kind: "network",
      message: "App Store Connect did not answer in time; retry shortly.",
    };
  }

  if (error instanceof AscApiError) {
    const { status } = error;
    const { code, detail, associated } = inspect(error.data);
    const base = { status, reason: code };

    // Not retried: the allowance is per key per rolling hour.
    if (status === 429 || hasPrefix(code, "RATE_LIMIT_EXCEEDED")) {
      return {
        ...base,
        kind: "quota",
        message:
          "App Store Connect rate limit exceeded for this API key (an hourly allowance per key). Wait before retrying.",
      };
    }
    if (status === 401 || hasPrefix(code, "NOT_AUTHORIZED")) {
      return {
        ...base,
        kind: "auth",
        message:
          "App Store Connect rejected the API key: it may be revoked, or its issuer ID or key ID does not match the private key. " +
          "Check --key-id, --issuer-id and --private-key (or the ASC_* variables).",
      };
    }
    if (status === 403 || hasPrefix(code, "FORBIDDEN_ERROR")) {
      return {
        ...base,
        kind: "permission",
        message: `App Store Connect refused this request: the API key's role may not allow it, or the key may be revoked.${appleDetail(detail, associated)}`,
      };
    }
    if (
      status === 404 ||
      hasPrefix(code, "NOT_FOUND") ||
      hasPrefix(code, "PATH_ERROR")
    ) {
      return {
        ...base,
        kind: "not_found",
        message: `App Store Connect found no such resource; check the app ID with the apps command.${appleDetail(detail, associated)}`,
      };
    }
    if (
      status === 400 ||
      hasPrefix(code, "PARAMETER_ERROR") ||
      hasPrefix(code, "ENTITY_INVALID")
    ) {
      return {
        ...base,
        kind: "invalid_input",
        message: `App Store Connect rejected the request as invalid.${appleDetail(detail, associated)}`,
      };
    }
    if (status >= 500) {
      return {
        ...base,
        kind: "unavailable",
        message: `App Store Connect could not complete the request (HTTP ${status}); retry shortly.`,
      };
    }
    return {
      ...base,
      kind: "unexpected",
      message: `App Store Connect answered with HTTP ${status}.${appleDetail(detail, associated)}`,
    };
  }

  const code = networkCode(error);
  if (code || error instanceof NetworkError) {
    return {
      kind: "network",
      message: `Network error while contacting App Store Connect${code ? ` (${code})` : ""}. Check connectivity and retry.`,
    };
  }

  return {
    kind: "unexpected",
    message: "Unexpected error while calling App Store Connect.",
  };
}
