import axios from 'axios';
import { env } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';

const logger = createLogger('AI');

export interface AIScreeningRecommendation {
  decision: 'INCLUDE' | 'EXCLUDE' | 'UNCERTAIN';
  confidence: number;
  reasoning: string;
}

export class AIService {
  private provider = env.AI_PROVIDER;
  private apiKey = env.AI_API_KEY;

  async getScreeningRecommendation(
    paper: { title: string; abstract?: string },
    protocol: {
      researchQuestions: Array<{ question: string }>;
      inclusionCriteria: Array<{ description: string }>;
      exclusionCriteria: Array<{ description: string }>;
    }
  ): Promise<AIScreeningRecommendation> {
    if (!this.apiKey) {
      logger.warn('No AI_API_KEY configured. Returning mock recommendation.');
      return {
        decision: 'UNCERTAIN',
        confidence: 0.5,
        reasoning: 'AI API key not configured. Please set AI_API_KEY in environment.',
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
      if (this.provider === 'gemini') {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.AI_MODEL}:generateContent?key=${this.apiKey}`;
        const response = await axios.post(url, {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        });

        const textResponse = response.data.candidates[0].content.parts[0].text;
        return JSON.parse(textResponse) as AIScreeningRecommendation;
      }

      // Default fallback
      return {
        decision: 'UNCERTAIN',
        confidence: 0.5,
        reasoning: `AI provider ${this.provider} not fully configured.`,
      };
    } catch (error) {
      logger.error({ err: error }, 'AI screening recommendation failed');
      return {
        decision: 'UNCERTAIN',
        confidence: 0.0,
        reasoning: 'AI service call failed.',
      };
    }
  }

  private async generateJson<T>(prompt: string, fallback: T): Promise<T> {
    if (!this.apiKey) {
      logger.warn('No AI_API_KEY configured. Returning fallback.');
      return fallback;
    }

    try {
      if (this.provider === 'gemini') {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${env.AI_MODEL}:generateContent?key=${this.apiKey}`;
        const response = await axios.post(url, {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        });

        const textResponse = response.data.candidates[0].content.parts[0].text;
        return JSON.parse(textResponse) as T;
      }

      return fallback;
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

    return this.generateJson(prompt, fallback);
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

    return this.generateJson(prompt, fallback);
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

    return this.generateJson(prompt, fallback);
  }
}
