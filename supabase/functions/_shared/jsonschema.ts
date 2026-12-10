// 依存なしの最小JSON Schema検証（このプロジェクトのスキーマで使う機能だけ）。
// 対応: type / required / properties / additionalProperties(bool|schema) / enum / minimum / maximum /
//       minLength / maxLength / pattern / items / minItems / maxItems
// 戻り値: エラー文字列の配列（空なら合格）。

// deno-lint-ignore no-explicit-any
type Schema = any;

export function validate(schema: Schema, data: unknown, path = '$'): string[] {
  const errors: string[] = [];
  const types: string[] = schema.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : [];

  if (types.length && !types.some((t) => matchesType(t, data))) {
    return [`${path}: type must be ${types.join('|')}`];
  }
  if (schema.enum && !schema.enum.includes(data)) errors.push(`${path}: must be one of ${schema.enum.join(',')}`);

  if (typeof data === 'string') {
    if (schema.minLength !== undefined && [...data].length < schema.minLength) errors.push(`${path}: too short`);
    if (schema.maxLength !== undefined && [...data].length > schema.maxLength) errors.push(`${path}: too long`);
    if (schema.pattern && !new RegExp(schema.pattern).test(data)) errors.push(`${path}: pattern mismatch`);
  }
  if (typeof data === 'number') {
    if (schema.minimum !== undefined && data < schema.minimum) errors.push(`${path}: below minimum`);
    if (schema.maximum !== undefined && data > schema.maximum) errors.push(`${path}: above maximum`);
  }
  if (Array.isArray(data)) {
    if (schema.minItems !== undefined && data.length < schema.minItems) errors.push(`${path}: too few items`);
    if (schema.maxItems !== undefined && data.length > schema.maxItems) errors.push(`${path}: too many items`);
    if (schema.items) data.forEach((v, i) => errors.push(...validate(schema.items, v, `${path}[${i}]`)));
  }
  if (isObject(data)) {
    for (const k of schema.required ?? []) if (!(k in data)) errors.push(`${path}.${k}: required`);
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(data)) {
      if (k in props) errors.push(...validate(props[k], v, `${path}.${k}`));
      else if (schema.additionalProperties === false) errors.push(`${path}.${k}: unexpected property`);
      else if (isObject(schema.additionalProperties)) errors.push(...validate(schema.additionalProperties, v, `${path}.${k}`));
    }
  }
  return errors;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function matchesType(t: string, v: unknown): boolean {
  switch (t) {
    case 'string': return typeof v === 'string';
    case 'integer': return typeof v === 'number' && Number.isInteger(v);
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'boolean': return typeof v === 'boolean';
    case 'array': return Array.isArray(v);
    case 'object': return isObject(v);
    case 'null': return v === null;
    default: return false;
  }
}

/** モデル出力から JSON を取り出す（コードフェンスや前後の文が混ざった場合に備える）。失敗時は null。 */
export function parseJsonLoose(text: string): unknown | null {
  const t = text.trim();
  try { return JSON.parse(t); } catch { /* fallthrough */ }
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) { try { return JSON.parse(fenced[1]); } catch { /* fallthrough */ } }
  const s = t.indexOf('{'), e = t.lastIndexOf('}');
  if (s >= 0 && e > s) { try { return JSON.parse(t.slice(s, e + 1)); } catch { /* fallthrough */ } }
  return null;
}
