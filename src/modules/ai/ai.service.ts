import { createLogger } from '../../config/logger.js';
import { isProviderConfigured, ProviderLlmClient } from './provider-llm.client.js';
import { z } from 'zod';

const logger = createLogger('AI');

const screeningRecommendationSchema = z.object({
  decision: z.enum(['INCLUDE', 'EXCLUDE', 'UNCERTAIN']),
  confidence: z.number().min(0).max(1),
  reasoning: z.string().min(1),
});

const topicAnalysisSchema = z.object({
  objectives: z.string().min(1),
  domain: z.string().min(1),
});

const picocSchema = z.object({
  population: z.string().min(1),
  intervention: z.string().min(1),
  comparator: z.string().min(1),
  outcome: z.string().min(1),
  context: z.string().min(1),
});

const researchQuestionsSchema = z.object({
  suggestedQuestions: z.array(z.string().min(1)).min(3).max(5),
});

export interface AIScreeningRecommendation {
  decision: 'INCLUDE' | 'EXCLUDE' | 'UNCERTAIN';
  confidence: number;
  reasoning: string;
}

export class AIService {
  private isConfigured = isProviderConfigured();
  private llm = new ProviderLlmClient();

  async getScreeningRecommendation(
    paper: { title: string; abstract?: string },
    protocol: {
      researchQuestions: Array<{ question: string }>;
      inclusionCriteria: Array<{ description: string }>;
      exclusionCriteria: Array<{ description: string }>;
    }
  ): Promise<AIScreeningRecommendation> {
    if (!this.isConfigured) {
      logger.warn('The active AI provider is not configured. Returning mock recommendation.');
      return {
        decision: 'UNCERTAIN',
        confidence: 0.5,
        reasoning: 'AI provider is not configured.',
      };
    }

    const prompt = `
You are an expert Systematic Literature Review screener.
Given the following review criteria and a paper's title and abstract, recommend whether this paper should be INCLUDED or EXCLUDED.

CRITERIA:
Inclusion: ${protocol.inclusionCriteria.map((c) => `- ${c.description}`).join('\n')}
Exclusion: ${protocol.exclusionCriteria.map((c) => `- ${c.description}`).join('\n')}
Questions: ${protocol.researchQuestions.map((q) => `- ${q.question}`).join('\n')}

PAPER:
Title: ${paper.title}
Abstract: ${paper.abstract || 'No abstract provided'}

Respond in JSON format with fields:
- "decision": ("INCLUDE" | "EXCLUDE" | "UNCERTAIN")
- "confidence": (number between 0 and 1)
- "reasoning": (concise explanation)
`;

    try {
      const result = await this.llm.generateJson(prompt);
      const parsed = screeningRecommendationSchema.safeParse(result);
      if (!parsed.success) {
        logger.warn('AI screening recommendation did not match the expected schema.');
        return { decision: 'UNCERTAIN', confidence: 0, reasoning: 'AI response did not match the expected format.' };
      }
      return parsed.data;
    } catch (error) {
      logger.error({ err: error }, 'AI screening recommendation failed');
      return {
        decision: 'UNCERTAIN',
        confidence: 0.0,
        reasoning: 'AI service call failed.',
      };
    }
  }

  private async generateJson<T>(prompt: string, fallback: T, schema: z.ZodType<T>): Promise<T> {
    if (!this.isConfigured) {
      logger.warn('The active AI provider is not configured. Returning fallback.');
      return fallback;
    }

    try {
      const result = await this.llm.generateJson(prompt);
      const parsed = schema.safeParse(result);
      if (!parsed.success) {
        logger.warn('AI response did not match the expected schema.');
        return fallback;
      }
      return parsed.data;
    } catch (error) {
      logger.error({ err: error }, 'AI generation failed');
      return fallback;
    }
  }

  async analyzeTopic(payload: { topic: string; language?: string }): Promise<{ objectives: string; domain: string }> {
    const prompt = `You are an expert Systematic Literature Review research methodology assistant.
Given the research topic: "${payload.topic}" (language: ${payload.language || 'English'}), formulate:
1. "objectives": A concise, formal academic research objective statement for this systematic literature review.
2. "domain": The specific primary academic domain or subdiscipline (e.g., "Computer Science / Software Engineering", "Healthcare Informatics", "Information Systems").

Respond in JSON format:
{
  "objectives": "string",
  "domain": "string"
}`;

    const fallback = {
      objectives: `Systematically investigate, synthesize, and evaluate current empirical evidence, methodologies, and outcomes concerning ${payload.topic}.`,
      domain: 'Computer Science / Software Engineering',
    };

    return this.generateJson(prompt, fallback, topicAnalysisSchema);
  }

  async generatePicoc(payload: {
    topic: string;
    objectives: string;
    domain: string;
    language?: string;
  }): Promise<{ population: string; intervention: string; comparator: string; outcome: string; context: string }> {
    const prompt = `You are an expert Systematic Literature Review research methodology assistant.
Given:
Topic: "${payload.topic}"
Objectives: "${payload.objectives}"
Domain: "${payload.domain}"

Formulate the PICO-C framework elements:
- "population": Target subject, group, codebase, or system under investigation
- "intervention": Method, technique, tool, algorithm, or practice being evaluated
- "comparator": Alternative baseline comparison (or "Traditional practices / Baseline methods")
- "outcome": Measurable effects, efficiency, quality attributes, or metrics evaluated
- "context": Academic, industrial, or experimental operational environment

Respond in JSON format:
{
  "population": "string",
  "intervention": "string",
  "comparator": "string",
  "outcome": "string",
  "context": "string"
}`;

    const fallback = {
      population: `${payload.topic} systems, artifacts, and practitioners`,
      intervention: 'Applied automated methodologies and modern techniques',
      comparator: 'Traditional baselines or manual engineering practices',
      outcome: 'Efficacy, accuracy, development throughput, and reliability',
      context: payload.domain || 'Software development and academic research environments',
    };

    return this.generateJson(prompt, fallback, picocSchema);
  }

  async generateRqs(payload: {
    topic: string;
    objectives: string;
    domain: string;
    language?: string;
    picoc: any;
  }): Promise<{ suggestedQuestions: string[] }> {
    const prompt = `You are an expert Systematic Literature Review research methodology assistant.
Given:
Topic: "${payload.topic}"
Objectives: "${payload.objectives}"
Domain: "${payload.domain}"
PICO-C: ${JSON.stringify(payload.picoc)}

Formulate 3 to 5 clear, academic Research Questions (RQs) suitable for this Systematic Literature Review.
Respond in JSON format:
{
  "suggestedQuestions": [
    "RQ1: ...",
    "RQ2: ...",
    "RQ3: ..."
  ]
}`;

    const fallback = {
      suggestedQuestions: [
        `RQ1: What are the state-of-the-art methodologies and frameworks reported in literature for ${payload.topic}?`,
        `RQ2: What empirical benefits, efficacy metrics, and improvements are observed when applying these approaches?`,
        `RQ3: What key challenges, limitations, and open research gaps remain unaddressed in the literature?`,
      ],
    };

    return this.generateJson(prompt, fallback, researchQuestionsSchema);
  }
}
