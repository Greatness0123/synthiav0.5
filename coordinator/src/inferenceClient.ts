/**
 * HTTP client for Kaggle endpoint with raw text stream handling.
 */

import fetch from 'node-fetch';
import { InferPayload } from './types/payload';
import { AbortController } from 'node-abort-controller';

export interface InferenceResult {
  thoughtTokens: string;
  actionJson: string;
  rtt: number;
  inferenceTime: number;
}

export class InferenceClient {
  private endpointUrl: string = '';

  setEndpoint(url: string) {
    this.endpointUrl = url;
  }

  hasEndpoint(): boolean {
    return !!this.endpointUrl;
  }

  async infer(
    payload: InferPayload,
    onToken: (token: string) => void
  ): Promise<InferenceResult> {
    if (!this.endpointUrl) {
      throw new Error('Inference endpoint URL not set');
    }

    const startTime = Date.now();
    let firstTokenTime = 0;

    const controller = new AbortController();
    let timeout: NodeJS.Timeout | null = null;

    const setInactivityTimeout = (ms: number) => {
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => {
        console.warn(`[InferenceClient] Request timed out after ${ms}ms of inactivity.`);
        controller.abort();
      }, ms);
    };

    // Wait up to 120 seconds for the initial connection and first token
    setInactivityTimeout(120000);

    try {
      const response = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal as any,
      });

      if (!response.ok) {
        let body = '';
        try { body = await response.text(); } catch (_) {}
        console.error(`[InferenceClient] HTTP ${response.status} ${response.statusText}`);
        console.error(`[InferenceClient] Response body: ${body}`);
        throw new Error(`Inference request failed: ${response.status} ${response.statusText} — ${body}`);
      }

      const reader = response.body!;
      let buffer = '';
      let thoughtTokens = '';
      let actionJson = '';
      let isAction = false;
      const separator = '---ACTION---';

      // Node-fetch body is a Node.js Readable stream
      for await (const chunk of (reader as any)) {
        if (firstTokenTime === 0) {
          firstTokenTime = Date.now();
        }
        // Once we are actively receiving data, allow up to 20 seconds of silence between chunks
        setInactivityTimeout(20000);

        const text = chunk.toString();

        if (!isAction) {
          buffer += text;
          const index = buffer.indexOf(separator);
          if (index !== -1) {
            const thoughtPart = buffer.substring(0, index);
            const newThought = thoughtPart.substring(thoughtTokens.length);
            if (newThought) {
              onToken(newThought);
            }
            thoughtTokens = thoughtPart;
            isAction = true;
            actionJson = buffer.substring(index + separator.length);
          } else {
            // Keep at least separator.length - 1 characters in the buffer to make sure
            // we don't stream a partial separator.
            const safeLength = buffer.length - separator.length + 1;
            if (safeLength > thoughtTokens.length) {
              const newThought = buffer.substring(thoughtTokens.length, safeLength);
              onToken(newThought);
              thoughtTokens = buffer.substring(0, safeLength);
            }
          }
        } else {
          actionJson += text;
        }
      }

      // Fallback: If the stream finished and we never officially saw the separator
      if (!isAction) {
        const jsonStart = buffer.indexOf('{');
        if (jsonStart !== -1) {
          thoughtTokens = buffer.substring(0, jsonStart);
          actionJson = buffer.substring(jsonStart);
          isAction = true;
        } else {
          thoughtTokens = buffer;
        }
      }

      const endTime = Date.now();
      const rtt = firstTokenTime - startTime;
      const inferenceTime = endTime - firstTokenTime;

      return {
        thoughtTokens,
        actionJson,
        rtt,
        inferenceTime,
      };
    } finally {
      if (timeout) {
        clearTimeout(timeout);
      }
    }
  }
}
