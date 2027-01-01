import Ajv from 'ajv';
import { allowedCategories, criterionKeys, hasImageSignature, IMAGE_TYPES, MAX_IMAGE_BYTES, TASK_TYPES } from '../../src/scoring/types';
import type { CriterionKey, ScoringInput, TaskType } from '../../src/scoring/types';

export const MAX_BODY_BYTES = 3 * 1024 * 1024;
const text = (maxLength = 4000) => ({ type: 'string', minLength: 1, maxLength });
const strings = (maxItems = 16) => ({ type: 'array', items: text(), maxItems });
const object = <T extends Record<string, unknown>>(properties: T) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const category = (task: TaskType) => task === 'general_task_1' ? { type: 'null' } : { type: 'string', enum: allowedCategories(task) };
export const inputSchema = object({
  task_type: { type: 'string', enum: TASK_TYPES },
  question_category: { anyOf: [{ type: 'string', enum: ['auto', ...allowedCategories('academic_task_1'), ...allowedCategories('academic_task_2')] }, { type: 'null' }] },
  question: text(12_000), essay: text(100_000),
  task_image: { anyOf: [{ type: 'null' }, object({ mime_type: { type: 'string', enum: IMAGE_TYPES }, data: text(Math.ceil(MAX_IMAGE_BYTES / 3) * 4) })] },
  rubric_version: { type: 'string', const: 'ielts_official_v1' },
});
export const analysisSchema = (task: TaskType, includeVisualFacts = false) => object({
  question_category: category(task), classification_confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  classification_notes: text(), task_requirements: { ...strings(), minItems: 1 }, potential_missing_context: strings(),
  ...(includeVisualFacts ? { visual_facts: strings(24) } : {}),
});
export const criterionSchema = object({
  evidence_quotes: strings(8),
  reason: text(),
  band: { anyOf: [{ type: 'number', minimum: 0, maximum: 9, multipleOf: 0.5 }, { type: 'null' }] },
  next_band_gap: text(),
});
export const singleCriterionSchema = object({
  evidence_quotes: strings(8),
  reason: text(),
  adjacent_band_decision: text(1200),
  band: { anyOf: [{ type: 'number', minimum: 0, maximum: 9, multipleOf: 0.5 }, { type: 'null' }] },
  next_band_gap: text(),
  needs_review: { type: 'boolean' },
});
export const criterionGroupSchema = (criteria: readonly CriterionKey[]) => object({
  criteria: object(Object.fromEntries(criteria.map(key => [key, singleCriterionSchema]))),
  quality_flags: strings(),
});
export const examinerSchema = (task: TaskType) => object({
  status: { type: 'string', enum: ['scored', 'partial', 'needs_input', 'review_required'] },
  criteria: object(Object.fromEntries(criterionKeys(task).map(key => [key, criterionSchema]))), quality_flags: strings(),
});
export const auditSchema = (task: TaskType) => object({
  affects_result: { type: 'boolean' },
  flagged_criteria: { type: 'array', items: { type: 'string', enum: criterionKeys(task) }, maxItems: 4, uniqueItems: true },
  issues: strings(),
});
const ajv = new Ajv({ allErrors: true, strict: true });
export function schemaErrors(schema: object, value: unknown): string[] {
  const validate = ajv.compile(schema);
  return validate(value) ? [] : (validate.errors ?? []).map(e => `${e.instancePath || '/'} ${e.message}`);
}
export class InputError extends Error {}
export function parseInput(value: unknown): ScoringInput {
  const issues = schemaErrors(inputSchema, value);
  if (issues.length) throw new InputError(`Invalid scoring data: ${issues.join('; ')}`);
  const input = value as ScoringInput;
  if (!input.question.trim() || !input.essay.trim()) throw new InputError('Please enter both the prompt and your essay.');
  if (!countHasWords(input.essay)) throw new InputError('Your essay needs text content to be evaluated.');
  if (input.task_type === 'general_task_1') {
    if (input.question_category !== null && input.question_category !== 'auto') throw new InputError('General Training Task 1 is a letter; chart labels are not used.');
    input.question_category = null;
  } else if (input.question_category !== 'auto' && !allowedCategories(input.task_type).includes(input.question_category!)) {
    throw new InputError('The prompt type does not match the selected task type.');
  }
  if (input.task_image) {
    const { data, mime_type } = input.task_image;
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) throw new InputError('Prompt image is not in valid base64 format.');
    const bytes = Buffer.from(data, 'base64');
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES || !hasImageSignature(bytes, mime_type)) throw new InputError('Prompt image must be a valid PNG, JPEG, or WebP, up to 2 MB.');
  }
  return input;
}
function countHasWords(text: string) { return /[\p{L}\p{N}]/u.test(text); }
