/**
 * HTTP client for Kaggle endpoint with raw text stream handling.
 */

import fetch from 'node-fetch';
import { InferPayload } from './types/payload.js';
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
    const timeout = setTimeout(() => controller.abort(), 30000);

    try {
      const response = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal as any,
      });

      if (!response.ok) {
        throw new Error(`Inference request failed: ${response.statusText}`);
      }

      const reader = response.body!;
      let thoughtTokens = '';
      let actionJson = '';
      let isAction = false;
      const separator = '---ACTION---';

      // Node-fetch body is a Node.js Readable stream
      for await (const chunk of (reader as any)) {
        if (firstTokenTime === 0) {
          firstTokenTime = Date.now();
        }

        const text = chunk.toString();

        if (!isAction) {
          if (text.includes(separator)) {
            const parts = text.split(separator);
            thoughtTokens += parts[0];
            onToken(parts[0]);
            isAction = true;
            actionJson += parts.slice(1).join(separator);
          } else {
            thoughtTokens += text;
            onToken(text);
          }
        } else {
          actionJson += text;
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
      clearTimeout(timeout);
    }
  }
}
