type Schema = { properties?: Record<string, Schema>; required?: string[]; [key: string]: unknown };
type SourceEvidence = { id: string; text: string };
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

// Every option is sliced from the original essay. Never correct, lowercase,
// normalize whitespace, or match a model's paraphrase to a different passage.
export function sourceEvidence(essay: string): SourceEvidence[] {
  const excerpts: string[] = [];
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(essay)) {
    let remaining = segment.trim();
    while (remaining.length > 2000) {
      let end = remaining.lastIndexOf(' ', 2000);
      if (end < 1000) end = 2000;
      if (/[\uD800-\uDBFF]/.test(remaining[end - 1])) end--;
      excerpts.push(remaining.slice(0, end).trim());
      remaining = remaining.slice(end).trim();
    }
    if (remaining) excerpts.push(remaining);
  }
  return excerpts.map((text, index) => ({ id: `s${index + 1}`, text }));
}

function rewriteCriterionWireSchema(item: Schema, sourceIds: string[]) {
  const { evidence_quotes: quotes, ...properties } = item.properties!;
  const orderedKeys = [
    'evidence_ids',
    ...Object.keys(properties).filter(key => key !== 'band' && key !== 'next_band_gap'),
    ...(Object.hasOwn(properties, 'band') ? ['band'] : []),
    ...(Object.hasOwn(properties, 'next_band_gap') ? ['next_band_gap'] : []),
  ];
  const orderedProps: Record<string, Schema> = {
    evidence_ids: { ...quotes, items: { type: 'string', enum: sourceIds } },
  };
  for (const key of orderedKeys) {
    if (key !== 'evidence_ids' && Object.hasOwn(properties, key)) orderedProps[key] = properties[key];
  }
  item.properties = orderedProps;
  item.required = orderedKeys.filter(key => (item.required ?? []).includes(key === 'evidence_ids' ? 'evidence_quotes' : key));
  item.propertyOrdering = orderedKeys;
}

function resolveCriterionIds(item: unknown, byId: Map<string, string>) {
  if (!isRecord(item) || !Array.isArray(item.evidence_ids) || 'evidence_quotes' in item) throw new Error('Missing evidence IDs.');
  const { evidence_ids, ...rest } = item;
  const quotes = evidence_ids.map(id => {
    if (typeof id !== 'string' || !byId.has(id)) throw new Error('Unknown evidence ID.');
    return byId.get(id)!;
  });
  return { ...rest, evidence_quotes: quotes };
}

// Use constrained source IDs on the model wire, keeping evidence_quotes in the
// public result and the strict validator. Supports both single-criterion and
// multi-criterion schemas (including focused rechecks).
export function prepareEvidence(schema: object, data: unknown) {
  if (!isRecord(data) || typeof data.original_essay !== 'string') return null;
  const root = schema as Schema;
  const isSingle = !!root.properties?.evidence_quotes;
  const sourceCriteria = root.properties?.criteria?.properties;
  const isMulti = !!sourceCriteria && Object.values(sourceCriteria).every(item => item.properties?.evidence_quotes);
  if (!isSingle && !isMulti) return null;
  const sources = sourceEvidence(data.original_essay);
  if (!sources.length) return null;
  const sourceIds = sources.map(source => source.id);
  const wireSchema = structuredClone(schema) as Schema;
  if (isSingle) {
    rewriteCriterionWireSchema(wireSchema, sourceIds);
  } else {
    for (const item of Object.values(wireSchema.properties!.criteria.properties!)) {
      rewriteCriterionWireSchema(item, sourceIds);
    }
  }
  const byId = new Map(sources.map(source => [source.id, source.text]));
  return {
    schema: wireSchema,
    data: { ...data, original_evidence: sources },
    instruction: `Evidence transport: The response schema uses evidence_ids INSTEAD OF evidence_quotes. Select 1 to 3 relevant IDs from original_evidence, or an empty array only if the criterion is unassessable or band 0. The server will copy those exact original excerpts into evidence_quotes. Never invent an ID, output quote text in evidence_ids, or correct the source excerpts. Read the full original essay and assess normally; these IDs select evidence only and do not determine bands.`,
    resolve(value: unknown): unknown {
      if (isSingle) return resolveCriterionIds(value, byId);
      if (!isRecord(value) || !isRecord(value.criteria)) return value;
      const criteria = Object.fromEntries(Object.entries(value.criteria).map(([key, item]) => {
        if (!Object.hasOwn(sourceCriteria!, key)) return [key, item]; // Let the full schema reject unknown criteria.
        return [key, resolveCriterionIds(item, byId)];
      }));
      return { ...value, criteria };
    },
  };
}
