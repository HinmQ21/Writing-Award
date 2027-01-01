import { createHash, randomUUID } from 'node:crypto';
import rubric from '../rubrics/ielts-official-v1.json';
import { countWords, criterionKeys } from '../../src/scoring/types';
import type { Criterion, CriterionKey, ExaminerOutput, ScoringInput, ScoringResult, TaskAnalysis } from '../../src/scoring/types';
import { analysisSchema, auditSchema, criterionGroupSchema, examinerSchema, parseInput, schemaErrors } from './schemas';
import { ANALYZER_PROMPT, AUDIT_PROMPT, CHECKLISTS, domainGraderPrompt, PROMPT_VERSION } from './prompts';
import { ProviderError } from './gemini';
import type { Generate, ThinkingLevel } from './gemini';

export type EngineOptions = {
  generate: Generate;
  analyzerModel?: string;
  analyzerFallbackModel?: string;
  analyzerFallbackModels?: string[];
  examinerModel?: string;
  examinerFallbackModel?: string;
  examinerFallbackModels?: string[];
  signal?: AbortSignal;
  log?: (event: object) => void;
};
type ScoringStage = 'analyze' | 'examine' | 'audit' | 'reassess';
type SingleCriterionOutput = Criterion & { adjacent_band_decision: string; needs_review: boolean };
type CriterionGroupOutput = { criteria: Partial<Record<CriterionKey, SingleCriterionOutput>>; quality_flags: string[] };

export function overallBand(bands: number[]): number {
  if (bands.length !== 4 || bands.some(b => !Number.isFinite(b) || b < 0 || b > 9 || b * 2 % 1 !== 0)) throw new Error('Exactly four valid bands required.');
  return Math.floor((bands.reduce((sum, b) => sum + b, 0) / 4) * 2 + 0.5) / 2;
}
const INCONSISTENCY = /contradict|inconsisten|mâu thuẫn|bất nhất/iu;
type Issue = { criterion: CriterionKey; message: string; hard: boolean; diagnostics?: string[] };

export function validateAssessment(value: unknown, input: ScoringInput): Issue[] {
  const keys = criterionKeys(input.task_type);
  const shape = schemaErrors(examinerSchema(input.task_type), value);
  if (shape.length) return keys.map(criterion => ({ criterion, message: 'The scoring result is missing some criteria or contains invalid information. Please double-check the prompt and your original essay, then try scoring again.', hard: true, diagnostics: shape }));
  const result = value as ExaminerOutput;
  const issues: Issue[] = [];
  const taskKey = keys[0];
  for (const criterion of keys) {
    const item = result.criteria[criterion]!;
    if (item.evidence_quotes.some(q => !q.trim() || !input.essay.includes(q))) issues.push({ criterion, message: 'The quote does not match the original text verbatim.', hard: true });
    if (item.band !== null && item.band > 0 && !item.evidence_quotes.length) issues.push({ criterion, message: 'Missing a quote as evidence for the band.', hard: true });
    if (item.band === null && result.status === 'scored') issues.push({ criterion, message: 'Some criteria in the scored result could not be evaluated.', hard: true });
    // A suspicion triggers an audit; it never changes a band automatically.
    if (criterion === taskKey && item.band !== null && item.band >= 7 && /(?:does not|fails? to|missing|omits?|unaddressed|completely ignores?|no clear|không|chưa|thiếu|bỏ sót).{0,55}(?:opinion|position|overview|required|bullet|quan điểm|lập trường|tổng quan|yêu cầu)/iu.test(item.reason)) {
      issues.push({ criterion, message: 'High band score, but the explanation seems to note a missing key requirement.', hard: false });
    }
  }
  const numericBands = keys.map(k => ({ key: k, band: result.criteria[k]?.band })).filter((x): x is { key: CriterionKey; band: number } => typeof x.band === 'number');
  if (numericBands.length >= 2) {
    const min = Math.min(...numericBands.map(x => x.band));
    const max = Math.max(...numericBands.map(x => x.band));
    if (max - min >= 3) {
      const mean = numericBands.reduce((s, x) => s + x.band, 0) / numericBands.length;
      const outlier = numericBands.reduce((worst, cur) => Math.abs(cur.band - mean) > Math.abs(worst.band - mean) ? cur : worst);
      issues.push({ criterion: outlier.key, message: `Large band spread (${min}–${max}) across criteria; verify outlier criterion.`, hard: false });
    }
  }
  if (result.status === 'review_required') issues.push({ criterion: taskKey, message: 'The Examiner requests a recheck of the result.', hard: false });
  if (result.quality_flags.some(flag => INCONSISTENCY.test(flag))) issues.push({ criterion: taskKey, message: `The Examiner noted inconsistencies: ${result.quality_flags.join('; ')}`, hard: false });
  return issues;
}

export function criteriaRubric(taskType: ScoringInput['task_type'], criteria: readonly CriterionKey[]) {
  const taskRubric = taskType.endsWith('_1') ? rubric.tasks.task_1 : rubric.tasks.task_2;
  const bands: Record<string, Record<string, string>> = {};
  for (const level of ['9', '8', '7', '6', '5', '4', '3', '2', '1', '0'] as const) {
    const entry = taskRubric.bands[level] as Record<string, string>;
    bands[level] = Object.fromEntries(criteria.map(criterion => [criterion, entry[criterion] ?? entry.all_criteria ?? '']));
  }
  return {
    version: rubric.version,
    source_url: rubric.source_url,
    criteria,
    instructions: 'Match the best-fitting official band descriptor holistically for each assigned criterion. Positive features establish the band; limiting features bound it only when present at the described frequency (occasional minor slips are explicitly permitted at Band 8, and a few non-impeding errors at Band 7).',
    bands,
  };
}

export function buildFallbackChain(primary: string, list?: string[], single?: string): string[] {
  const raw = [...(list ?? []), ...(single ? [single] : [])].map(m => m?.trim()).filter((m): m is string => !!m);
  return [...new Set(raw)].filter(m => m !== primary);
}

export async function scoreWriting(raw: unknown, options: EngineOptions): Promise<ScoringResult> {
  const input = parseInput(raw);
  const requestId = randomUUID(), keys = criterionKeys(input.task_type);
  const analyzerPrimary = options.analyzerModel?.trim() || 'gemini-3.5-flash-lite';
  const examinerPrimary = options.examinerModel?.trim() || 'gemini-3.8-flash';
  const analyzer = { model: analyzerPrimary, fallbacks: buildFallbackChain(analyzerPrimary, options.analyzerFallbackModels, options.analyzerFallbackModel) };
  const examiner = { model: examinerPrimary, fallbacks: buildFallbackChain(examinerPrimary, options.examinerFallbackModels, options.examinerFallbackModel) };
  let lastExaminerModel = examiner.model;
  const examinerModelsUsed = new Set<string>();
  const hash = (s: string) => createHash('sha256').update(s).digest('hex');
  let calls = 0;

  const call = async (stage: ScoringStage, system: string, data: unknown, schema: object, thinkingLevel?: ThinkingLevel, includeImage = true) => {
    const isExaminer = stage === 'examine' || stage === 'reassess';
    const selection = isExaminer ? examiner : analyzer;
    const request = {
      system, data, schema,
      image: includeImage ? input.task_image : null,
      signal: options.signal,
      // Gemini counts thinking tokens against this cap, so short JSON stages need headroom too.
      maxOutputTokens: 8192,
      thinkingLevel,
    };
    const attempt = async (model: string) => {
      calls++;
      options.log?.({ event: 'scoring_stage', request_id: requestId, stage, model, prompt_version: PROMPT_VERSION });
      const generated = await options.generate({ ...request, model });
      if (isExaminer) { lastExaminerModel = model; examinerModelsUsed.add(model); }
      return generated;
    };
    while (true) {
      const current = selection.model;
      try { return await attempt(current); }
      catch (error) {
        const retryable = error instanceof ProviderError && ([429, 503].includes(error.httpStatus ?? 0) || (error.code === 'unavailable' && !error.httpStatus));
        if (!retryable || options.signal?.aborted) throw error;
        // Another parallel call may have already switched selection.model; advance only if still on current.
        if (selection.model === current) {
          const next = selection.fallbacks.shift();
          if (!next) throw error;
          selection.model = next;
          options.log?.({ event: 'scoring_model_fallback', request_id: requestId, stage, from_model: current, to_model: next, http_status: error.httpStatus, prompt_version: PROMPT_VERSION });
        }
      }
    }
  };

  const wordCount = countWords(input.essay);
  const candidate = { task_type: input.task_type, category_hint: input.question_category, question: input.question, original_essay: input.essay, word_count: wordCount, image_attached: !!input.task_image };
  const includeVisualFacts = input.task_type === 'academic_task_1' && !!input.task_image;
  const analyzeSchema = analysisSchema(input.task_type, includeVisualFacts);
  const analysisRaw = await call('analyze', ANALYZER_PROMPT, { task_type: input.task_type, category_hint: input.question_category, question: input.question, image_attached: !!input.task_image }, analyzeSchema, 'low', !!input.task_image);
  const analyzerModel = analyzer.model;
  if (schemaErrors(analyzeSchema, analysisRaw).length) throw new ProviderError('invalid_response', 'The prompt analysis format is incorrect. Please try again.');
  const analysis = analysisRaw as TaskAnalysis;
  const checklist = CHECKLISTS[analysis.question_category ?? 'letter'];

  const missingTask1Image = input.task_type === 'academic_task_1' && !input.task_image;
  const missingImageMessage = 'Missing Academic Task 1 prompt image: unable to verify data, features, and Task Achievement.';
  const gradeGroup = async (criteria: readonly CriterionKey[], stage: 'examine' | 'reassess', extra?: Record<string, unknown>): Promise<CriterionGroupOutput | null> => {
    const groupSchema = criterionGroupSchema(criteria);
    const groupData = {
      ...candidate,
      requested_criteria: criteria,
      analysis,
      official_rubric: criteriaRubric(input.task_type, criteria),
      rubric_version: rubric.version,
      checklist,
      ...(extra ?? {}),
    };
    const needImage = !!input.task_image && (criteria.includes('task_achievement') || input.task_type === 'academic_task_1');
    try {
      const rawOutput = await call(stage, domainGraderPrompt(input.task_type, criteria), groupData, groupSchema, 'medium', needImage);
      if (schemaErrors(groupSchema, rawOutput).length) return null;
      return rawOutput as CriterionGroupOutput;
    } catch (error) {
      if (!(error instanceof ProviderError) || error.code !== 'invalid_response') throw error;
      return null;
    }
  };

  // Run two independent parallel domain graders: Content/Discourse (TA/TR + CC) and Language (LR + GRA).
  // This isolates content judgment from language slips while keeping API call count lean (3 calls total).
  const discourseCriteria: CriterionKey[] = missingTask1Image ? ['coherence_cohesion'] : [keys[0], 'coherence_cohesion'];
  const languageCriteria: CriterionKey[] = ['lexical_resource', 'grammatical_range_accuracy'];
  const [discourseOut, languageOut] = await Promise.all([
    gradeGroup(discourseCriteria, 'examine'),
    gradeGroup(languageCriteria, 'examine'),
  ]);

  const criteriaMap: Partial<Record<CriterionKey, Criterion>> = {};
  const adjacentDecisions: Partial<Record<CriterionKey, string>> = {};
  const reviewFlagged: CriterionKey[] = [];
  let collectedFlags: string[] = [];
  if (missingTask1Image) {
    criteriaMap.task_achievement = {
      band: null,
      reason: missingImageMessage,
      evidence_quotes: [],
      next_band_gap: 'Please add the chart, table, map, or process image for a full evaluation.',
    };
    adjacentDecisions.task_achievement = 'Unassessable without the Academic Task 1 prompt image.';
  }
  const mergeGroup = (group: CriterionGroupOutput | null) => {
    if (!group) return;
    collectedFlags.push(...group.quality_flags);
    for (const [key, output] of Object.entries(group.criteria) as [CriterionKey, SingleCriterionOutput][]) {
      if (!output) continue;
      criteriaMap[key] = { band: output.band, reason: output.reason, evidence_quotes: output.evidence_quotes, next_band_gap: output.next_band_gap };
      adjacentDecisions[key] = output.adjacent_band_decision;
      if (output.needs_review) reviewFlagged.push(key);
    }
  };
  mergeGroup(discourseOut);
  mergeGroup(languageOut);

  const allKeysPresent = keys.every(key => !!criteriaMap[key]);
  const anyNullBand = keys.some(key => criteriaMap[key]?.band === null);
  let draft: ExaminerOutput | null = allKeysPresent ? {
    status: anyNullBand ? 'partial' : 'scored',
    criteria: criteriaMap,
    quality_flags: [...new Set(collectedFlags)],
  } : null;

  let issues: Issue[];
  if (draft) {
    issues = validateAssessment(draft, input);
  } else {
    // Only mark missing or invalid criteria as hard issues so reassessment repairs what actually failed.
    issues = [];
    for (const criterion of keys) {
      const item = criteriaMap[criterion];
      if (!item) {
        issues.push({ criterion, message: `Missing assessment for ${criterion}.`, hard: true });
      } else {
        if (item.evidence_quotes.some(q => !q.trim() || !input.essay.includes(q))) issues.push({ criterion, message: 'The quote does not match the original text verbatim.', hard: true });
        if (item.band !== null && item.band > 0 && !item.evidence_quotes.length) issues.push({ criterion, message: 'Missing a quote as evidence for the band.', hard: true });
      }
    }
  }
  for (const criterion of reviewFlagged) {
    if (!issues.some(i => i.criterion === criterion)) {
      issues.push({ criterion, message: `The ${criterion} assessor flagged boundary uncertainty for adjudication.`, hard: false });
    }
  }
  let unresolved: string[] = [];
  options.log?.({ event: 'scoring_validation', request_id: requestId, stage: 'initial', assessment: draft, adjacent_decisions: adjacentDecisions, issues });

  let regraded = false;
  const pinnedRubric = input.task_type.endsWith('_1') ? rubric.tasks.task_1 : rubric.tasks.task_2;
  if (issues.length) {
    try {
      const auditRaw = await call('audit', AUDIT_PROMPT, {
        ...candidate,
        analysis,
        official_rubric: pinnedRubric,
        assessment: draft,
        adjacent_band_decisions: adjacentDecisions,
        validation_issues: issues,
      }, auditSchema(input.task_type), 'medium', !!input.task_image);
      if (schemaErrors(auditSchema(input.task_type), auditRaw).length) throw new Error('Invalid audit.');
      const audit = auditRaw as { affects_result: boolean; flagged_criteria: CriterionKey[]; issues: string[] };
      const hardCriteria = issues.filter(i => i.hard).map(i => i.criterion);
      const missingCriteria = keys.filter(key => !criteriaMap[key]);
      const affected = [...new Set([...hardCriteria, ...missingCriteria, ...(audit.affects_result ? audit.flagged_criteria : [])])]
        .filter(c => !(missingTask1Image && c === 'task_achievement'));
      if (audit.affects_result && !affected.length) affected.push(...keys.filter(c => !(missingTask1Image && c === 'task_achievement')));
      if (affected.length) {
        regraded = true;
        const reassessed = await gradeGroup(affected, 'reassess', {
          previous_assessment: draft,
          adjudication_issues: [...issues.map(i => i.message), ...audit.issues],
        });
        // Keep the earlier bands visible, but never present a confirmed, unrepaired problem as scored.
        if (!reassessed) throw new Error('Invalid reassessment.');
        // The reassessment answers earlier inconsistency flags; only ones it raises again still count.
        collectedFlags = collectedFlags.filter(flag => !INCONSISTENCY.test(flag));
        mergeGroup(reassessed);
        const nowComplete = keys.every(key => !!criteriaMap[key]);
        const nowAnyNull = keys.some(key => criteriaMap[key]?.band === null);
        draft = nowComplete ? {
          status: nowAnyNull ? 'partial' : 'scored',
          criteria: criteriaMap,
          quality_flags: [...new Set(collectedFlags)],
        } : null;
        issues = validateAssessment(draft, input);
        options.log?.({ event: 'scoring_validation', request_id: requestId, stage: 'final', assessment: draft, adjacent_decisions: adjacentDecisions, issues });
        // Only hard issues or material semantic contradictions prevent scoring after reassessment.
        unresolved = issues.filter(i => i.hard || /missing key requirement|inconsistenc/iu.test(i.message)).map(i => i.message);
      } else {
        // Audit confirmed soft suspicions do not affect the result; hard issues still cannot be bypassed.
        unresolved = issues.filter(i => i.hard).map(i => i.message);
      }
    } catch (error) {
      if (options.signal?.aborted) throw error;
      options.log?.({ event: 'scoring_review_failed', request_id: requestId, code: error instanceof ProviderError ? error.code : 'invalid_review', prompt_version: PROMPT_VERSION });
      unresolved = ['Unable to verify the inconsistencies in the scoring result.', ...issues.map(i => i.message)];
    }
  }

  const validShape = !schemaErrors(examinerSchema(input.task_type), draft).length;
  const assessment = validShape ? structuredClone(draft as ExaminerOutput) : null;
  if (issues.some(i => i.hard) && !unresolved.length) unresolved = issues.filter(i => i.hard).map(i => i.message);
  const flags = [...(assessment?.quality_flags ?? []), ...unresolved];
  let status = assessment?.status ?? 'review_required';
  let criteria = assessment?.criteria ?? null;
  if (!validShape || issues.some(i => i.hard)) criteria = null;
  if (unresolved.length || !criteria) status = 'review_required';
  if (analysis.classification_confidence === 'low') flags.push('Task type could not be definitively determined; please cross-check with the original prompt requirements.');
  if (missingTask1Image) {
    flags.push(missingImageMessage);
    if (criteria?.task_achievement) criteria.task_achievement = { band: null, reason: missingImageMessage, evidence_quotes: [], next_band_gap: 'Please add the chart, table, map, or process image for a full evaluation.' };
    if (status === 'scored') status = 'partial';
    if (!analysis.potential_missing_context.includes(missingImageMessage)) analysis.potential_missing_context.push(missingImageMessage);
  }
  const bands = keys.map(key => criteria?.[key]?.band ?? null);
  if (bands.some(b => b === null) && status === 'scored') status = 'partial';
  const result: ScoringResult = {
    ...analysis, status, task_type: input.task_type, word_count: wordCount,
    estimated_overall_band: status === 'scored' && bands.every((b): b is number => b !== null) ? overallBand(bands) : null,
    criteria, quality_flags: [...new Set(flags)], rubric_version: input.rubric_version, prompt_version: PROMPT_VERSION,
    examiner_model: lastExaminerModel, examiner_models_used: [...examinerModelsUsed], analyzer_model: analyzerModel, request_id: requestId, scored_at: new Date().toISOString(), rounding_rule: 'nearest_half_up',
  };
  options.log?.({ event: 'scoring_complete', request_id: requestId, question_sha256: hash(input.question), essay_sha256: hash(input.essay), rubric_sha256: rubric.source_sha256, calls, regraded, result });
  return result;
}
