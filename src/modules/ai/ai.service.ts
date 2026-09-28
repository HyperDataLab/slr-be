import axios from 'axios';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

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
}
