import axios from 'axios';

const GENERATE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

/** The key travels in a header, never in the URL, so it cannot end up in a request log. */
const API_KEY_HEADER = 'x-goog-api-key';

/** Asks Gemini for a JSON answer to `prompt`. Returns the raw HTTP response. */
export const generateGeminiJson = (
  apiKey: string,
  model: string,
  prompt: string,
  options?: { timeoutMs?: number },
) =>
  axios.post(
    `${GENERATE_URL}/${encodeURIComponent(model)}:generateContent`,
    {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json' },
    },
    { headers: { [API_KEY_HEADER]: apiKey }, ...(options?.timeoutMs ? { timeout: options.timeoutMs } : {}) },
  );
