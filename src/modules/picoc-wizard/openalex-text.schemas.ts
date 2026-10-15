import { z } from 'zod';

export const OPENALEX_TEXT_CLASSIFIER_VERSION = '2' as const;
export const OPENALEX_TEXT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const OPENALEX_TEXT_MAX_SERIALIZED_RESULT_BYTES = 128 * 1024;

const inputTextSchema = z.string().max(4000);

export function normalizeOpenAlexInputText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export const openAlexTextInputSchema = z.object({
  title: inputTextSchema,
  abstract: inputTextSchema.optional(),
}).strict().superRefine(({ title, abstract }, context) => {
  const titleLength = Array.from(normalizeOpenAlexInputText(title)).length;
  const abstractLength = Array.from(normalizeOpenAlexInputText(abstract ?? '')).length;
  const combinedLength = titleLength + abstractLength;
  if (titleLength > 2000 || abstractLength > 2000 || combinedLength < 20 || combinedLength > 2000) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Trimmed title and abstract must total 20 to 2000 characters',
      path: ['abstract'],
    });
  }
});

export const openAlexTextTaxonSchema = z.object({
  id: z.string().min(1).max(500),
  label: z.string().min(1).max(500),
}).strict();

export const openAlexTextTopicSchema = openAlexTextTaxonSchema.extend({
  score: z.number().min(0).max(1).optional(),
  subfield: openAlexTextTaxonSchema.optional(),
  field: openAlexTextTaxonSchema.optional(),
  domain: openAlexTextTaxonSchema.optional(),
}).strict();

export const openAlexTextKeywordSchema = openAlexTextTaxonSchema.extend({
  score: z.number().min(0).max(1).optional(),
}).strict();

export const openAlexTextResultSchema = z.object({
  classifierVersion: z.literal(OPENALEX_TEXT_CLASSIFIER_VERSION),
  primaryTopic: openAlexTextTopicSchema.nullable(),
  topics: z.array(openAlexTextTopicSchema).max(100),
  keywords: z.array(openAlexTextKeywordSchema).max(200),
  providerNote: z.string().max(1000).nullable(),
}).strict();

export type OpenAlexTextInput = z.infer<typeof openAlexTextInputSchema>;
export type OpenAlexTextResult = z.infer<typeof openAlexTextResultSchema>;

const providerTaxonSchema = z.object({
  id: z.string().min(1).max(500),
  display_name: z.string().min(1).max(500),
}).passthrough();

const providerTopicSchema = providerTaxonSchema.extend({
  score: z.number().min(0).max(1).optional(),
  subfield: providerTaxonSchema.optional(),
  field: providerTaxonSchema.optional(),
  domain: providerTaxonSchema.optional(),
}).passthrough();

const providerKeywordSchema = providerTaxonSchema.extend({
  score: z.number().min(0).max(1).optional(),
}).passthrough();

export const openAlexTextProviderResponseSchema = z.object({
  meta: z.object({ note: z.string().max(1000).optional() }).passthrough().optional(),
  primary_topic: providerTopicSchema.nullable().optional(),
  topics: z.array(providerTopicSchema).max(100).optional(),
  keywords: z.array(providerKeywordSchema).max(200).optional(),
}).passthrough().superRefine((value, context) => {
  const hasClassificationData = 'primary_topic' in value || 'topics' in value || 'keywords' in value;
  const hasProviderNote = typeof value.meta?.note === 'string';
  if (!hasClassificationData && !hasProviderNote) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'OpenAlex response has no classification fields or provider note' });
  }
});

export function normalizeOpenAlexTextResult(response: unknown): OpenAlexTextResult {
  const parsed = openAlexTextProviderResponseSchema.safeParse(response);
  if (!parsed.success) throw new Error('Malformed OpenAlex /text response');

  const topic = (value: z.infer<typeof providerTopicSchema>) => ({
    id: value.id,
    label: value.display_name,
    ...(value.score === undefined ? {} : { score: value.score }),
    ...(value.subfield ? { subfield: { id: value.subfield.id, label: value.subfield.display_name } } : {}),
    ...(value.field ? { field: { id: value.field.id, label: value.field.display_name } } : {}),
    ...(value.domain ? { domain: { id: value.domain.id, label: value.domain.display_name } } : {}),
  });
  const result = openAlexTextResultSchema.parse({
    classifierVersion: OPENALEX_TEXT_CLASSIFIER_VERSION,
    primaryTopic: parsed.data.primary_topic ? topic(parsed.data.primary_topic) : null,
    topics: (parsed.data.topics ?? []).map(topic),
    keywords: (parsed.data.keywords ?? []).map((keyword) => ({
      id: keyword.id,
      label: keyword.display_name,
      ...(keyword.score === undefined ? {} : { score: keyword.score }),
    })),
    providerNote: parsed.data.meta?.note?.trim() || null,
  });

  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > OPENALEX_TEXT_MAX_SERIALIZED_RESULT_BYTES) {
    throw new Error('OpenAlex /text response exceeded the result size limit');
  }
  return result;
}
