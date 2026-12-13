import type { CaseFacts, PhotoMeta } from "./types";

export class InputError extends Error {}

type InputCheck = (value: unknown, field: string) => void;

function check(matches: (value: unknown) => boolean, expected: string): InputCheck {
  return (value, field) => {
    if (!matches(value)) throw new InputError(`${field} 必须${expected}`);
  };
}

function optional(validate: InputCheck): InputCheck {
  return (value, field) => {
    if (value !== undefined) validate(value, field);
  };
}

function arrayOf(validate: InputCheck): InputCheck {
  return (value, field) => {
    if (!Array.isArray(value)) throw new InputError(`${field} 必须是数组`);
    value.forEach((item, index) => validate(item, `${field}[${index}]`));
  };
}

function checkObject<T extends object>(
  value: unknown,
  fields: { [Field in keyof T]-?: InputCheck },
  prefix = "",
): T {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new InputError(`${prefix || "请求体"}必须是 JSON 对象`);
  }

  const input = value as Record<string, unknown>;
  for (const [field, validate] of Object.entries<InputCheck>(fields)) {
    validate(input[field], prefix ? `${prefix}.${field}` : field);
  }
  return input as T;
}

function isTimestamp(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return false;

  // 避免 Date.parse 将不存在的日期顺延到下月。
  const date = new Date(`${match[1]}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === match[1];
}

const nonBlankText = check(value => typeof value === "string" && value.trim().length > 0, "是非空字符串");
const boolean = check(value => typeof value === "boolean", "是 JSON 布尔值");
const nonNegative = check(value => typeof value === "number" && Number.isFinite(value) && value >= 0, "是非负有限数");
const timestamp = check(isTimestamp, "是带时区的有效 ISO 日期时间");

export function parsePhoto(value: unknown, field = ""): PhotoMeta {
  return checkObject<PhotoMeta>(value, {
    source: check(value => value === "camera" || value === "gallery", "是 camera 或 gallery"),
    gpsKm: optional(nonNegative),
    takenAt: optional(timestamp),
  }, field);
}

function checkLowCarbon(value: unknown, field: string): void {
  checkObject<NonNullable<CaseFacts["demoLowCarbon"]>>(value, {
    part: check(value => value === "bumper" || value === "lamp" || value === "glass", "是 bumper、lamp 或 glass"),
    damageCm: nonNegative,
    replaceQuote: nonNegative,
    repairLabor: optional(nonNegative),
  }, field);
}

export function parseCaseFacts(value: unknown): CaseFacts {
  return checkObject<CaseFacts>(value, {
    id: nonBlankText,
    reportedAt: timestamp,
    estimatedAmount: nonNegative,
    hasInjury: boolean,
    customerWantsOnsite: boolean,
    consentSelfService: boolean,
    riskFlags: arrayOf(nonBlankText),
    photos: optional(arrayOf(parsePhoto)),
    assessmentApproved: optional(boolean),
    demoLowCarbon: optional(checkLowCarbon),
  });
}

export function parseAssessment(value: unknown): { approved: boolean } {
  return checkObject<{ approved: boolean }>(value, { approved: boolean });
}

interface AcceptanceInput {
  lossAssessorId: string;
  acceptorId: string;
  amount: number;
  onsite?: boolean;
}

export function parseAcceptance(value: unknown): AcceptanceInput {
  return checkObject<AcceptanceInput>(value, {
    lossAssessorId: nonBlankText,
    acceptorId: nonBlankText,
    amount: nonNegative,
    onsite: optional(boolean),
  });
}
