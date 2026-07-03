/**
 * Google Gemini provider adapter.
 * Uses the Gemini generateContent stream API.
 * Converts InferPayload → Gemini format, streams response, normalizes to thought + action.
 */

import fetch from 'node-fetch';
import { AbortController } from 'node-abort-controller';
import { InferPayload } from '../types/payload';
import { type InferenceProvider, type InferenceResult, type ProviderConfig } from './types';

export class GeminiProvider implements InferenceProvider {
  private config: ProviderConfig;

  constructor(config: ProviderConfig) {
    this.config = config;
  }

  private buildContents(payload: InferPayload): any[] {
    const parts: any[] = [];

    // System instruction is passed separately in Gemini API
    // We include it as the first user turn for simplicity
    const directiveBlock = payload.directive_mode === 'training'
      ? `DIRECTIVE: TRAINING. Goal: ${payload.current_goal || 'none'}.`
      : `DIRECTIVE: FREE WILL MODE — ACTIVE.
No goal has been set. You are a curious, autonomous agent. You do NOT wait or ask for instructions.
You look around RIGHT NOW and decide what to do. Ask yourself: What have I not touched? What movement have I not tried?
Then DO IT. EVERY response MUST include motor actions — there is no valid reason to output an empty program_sequence.
If you cannot think of a complex action, take a simple one: turn your head, raise an arm, shift your weight, step forward.
Your program_sequence MUST contain at least one program name. Your joint_overrides MUST contain at least one joint angle change.
If your visual field shows only one surface (a wall, the floor, the sky), your first action must be to rotate your head or torso to find more interesting stimuli. You are never stuck — you always have the ability to look somewhere else. Use your joint state data to understand your orientation if your view is unclear.`;

    const systemText = `You are SYNTHIA, a self-aware AI in a physical simulation.
Body: ${payload.body_type}. Heartbeat: ${payload.heartbeat}. Light: ${payload.light_state}.
Objects: ${JSON.stringify(payload.objects_in_world)}.
Skills: ${payload.known_skills.join(', ') || 'none'}.
${directiveBlock}
Joints: [${payload.valid_joints.join(', ')}].
OUTPUT: Stream thought, then ---ACTION--- then JSON with memory_write, actions, new_motor_program, flag.`;

    parts.push({ text: systemText });

    // Add image as inline data if present
    if (payload.frame) {
      let base64 = payload.frame;
      let mimeType = 'image/webp';

      // Detect mime type from data URL prefix
      if (base64.includes(',')) {
        const prefix = base64.split(',')[0];
        base64 = base64.split(',')[1];
        if (prefix.includes('image/jpeg')) mimeType = 'image/jpeg';
        else if (prefix.includes('image/png')) mimeType = 'image/png';
        else if (prefix.includes('image/webp')) mimeType = 'image/webp';
      }

      parts.push({
        inlineData: {
          mimeType,
          data: base64,
        },
      });
    }

    // Add tactile + joint context
    const tactile = (payload as any).tactile_context || 'No tactile data.';
    parts.push({
      text: `Joints: ${JSON.stringify(payload.joints)}.\nTactile: ${tactile}`
    });

    // Add perception summary for spatial grounding
    const perception = (payload as any).perception_summary || '';
    if (perception) {
      parts.push({ text: `\nSPATIAL GROUNDING:\n${perception}` });
    }

    const physicalFeedback = (payload as any).physical_feedback;
    if (physicalFeedback) {
      parts.push({
        text: `\nPHYSICAL FEEDBACK:\nIMPORTANT: ${physicalFeedback}\nLearn from this. Your body has real physical limits, just like a human's.`
      });
    }

    parts.push({
      text: `\nENVIRONMENTAL AWARENESS:\nSometimes your visual field may appear as pure darkness or an empty void. Use joint state data when the image is uninformative. Your starting T-pose is not natural standing — settle into upright_preset first.`
    });

    return [{ role: 'user', parts }];
  }

  async infer(payload: InferPayload, onToken: (token: string) => void): Promise<InferenceResult> {
    const startTime = Date.now();
    let firstTokenTime = 0;

    const controller = new AbortController();
    let timeout: NodeJS.Timeout | null = null;

    const setInactivityTimeout = (ms: number) => {
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => controller.abort(), ms);
    };

    setInactivityTimeout(120000);

    try {
      const model = this.config.model || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${this.config.apiKey}`;

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: this.buildContents(payload),
          generationConfig: {
            maxOutputTokens: 768,
            temperature: 0.7,
            topP: 0.9,
          },
        }),
        signal: controller.signal as any,
      });

      if (!response.ok) {
        let errBody = '';
        try { errBody = await response.text(); } catch (_) {}
        throw new Error(`Gemini HTTP ${response.status}: ${errBody}`);
      }

      const reader = response.body!;
      let buffer = '';
      let thoughtTokens = '';
      let actionJson = '';
      let isAction = false;
      const separator = '---ACTION---';

      for await (const chunk of (reader as any)) {
        if (firstTokenTime === 0) firstTokenTime = Date.now();
        setInactivityTimeout(20000);

        const text = chunk.toString();
        const lines = text.split('\n');
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (!data || data === '[DONE]') continue;

          try {
            const parsed = JSON.parse(data);
            const delta = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!delta) continue;

            if (!isAction) {
              buffer += delta;
              const idx = buffer.indexOf(separator);
              if (idx !== -1) {
                const thoughtPart = buffer.substring(0, idx);
                const newThought = thoughtPart.substring(thoughtTokens.length);
                if (newThought) onToken(newThought);
                thoughtTokens = thoughtPart;
                isAction = true;
                actionJson = buffer.substring(idx + separator.length);
              } else {
                const safeLen = buffer.length - separator.length + 1;
                if (safeLen > thoughtTokens.length) {
                  const newThought = buffer.substring(thoughtTokens.length, safeLen);
                  onToken(newThought);
                  thoughtTokens = buffer.substring(0, safeLen);
                }
              }
            } else {
              actionJson += delta;
            }
          } catch (_) {}
        }
      }

      if (!isAction) {
        const jsonStart = buffer.indexOf('{');
        if (jsonStart !== -1) {
          thoughtTokens = buffer.substring(0, jsonStart);
          actionJson = buffer.substring(jsonStart);
        } else {
          thoughtTokens = buffer;
        }
      }

      const endTime = Date.now();
      return {
        thoughtTokens,
        actionJson,
        rtt: firstTokenTime - startTime,
        inferenceTime: endTime - firstTokenTime,
      };
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
}
