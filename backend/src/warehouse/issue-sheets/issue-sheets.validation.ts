import { BadRequestException } from '@nestjs/common';

export function invalid(message: string): never {
  throw new BadRequestException({ code: 'INVALID_ISSUE_SHEET_INPUT', message });
}
export function sheetRecord(value: unknown, keys: readonly string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid('Ожидается объект.');
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => !keys.includes(key)))
    invalid('Переданы неизвестные поля.');
  return body;
}
export function text(value: unknown, max: number, nullable = false) {
  if (nullable && (value === null || value === '')) return null;
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > max ||
    value.includes('\0')
  )
    invalid('Некорректное текстовое поле.');
  return value.trim();
}
export function sha256(value: unknown) {
  const hash = text(value, 64)!;
  if (!/^[a-fA-F0-9]{64}$/.test(hash))
    invalid('sourceFileHash должен содержать SHA-256.');
  return hash.toLowerCase();
}
export function integer(value: unknown, fallback?: number, max = 2147483647) {
  if (value === undefined && fallback !== undefined) return fallback;
  if (
    (typeof value !== 'string' && typeof value !== 'number') ||
    !/^[1-9]\d{0,9}$/.test(String(value))
  )
    invalid('Ожидается положительное целое число.');
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result > max)
    invalid('Число вне допустимого диапазона.');
  return result;
}
export function enumValue<T extends string>(
  value: unknown,
  values: readonly T[],
  fallback?: T,
): T {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || !values.includes(value as T))
    invalid('Недопустимое значение фильтра или статуса.');
  return value as T;
}
export function enumList<T extends string>(
  value: unknown,
  values: readonly T[],
) {
  const list = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  if (!list.length || list.length > values.length)
    invalid('Некорректный список статусов.');
  return [...new Set(list.map((v) => enumValue(v, values)))];
}
export function boolean(value: unknown) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  invalid('Ожидается true или false.');
}
export function date(value: unknown) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(
      value,
    )
  )
    invalid('Некорректная дата.');
  const result = new Date(value);
  const calendarDate = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (
    !Number.isFinite(result.getTime()) ||
    !Number.isFinite(calendarDate.getTime()) ||
    calendarDate.toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    invalid('Некорректная дата.');
  return result;
}
