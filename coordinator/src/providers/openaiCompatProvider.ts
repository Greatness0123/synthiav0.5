/**
 * OpenAI-compatible provider adapter.
 * Works with NVIDIA NIM, OpenRouter, Groq, and any OpenAI-compatible API.
 * Converts InferPayload → chat messages, streams response, normalizes to thought + action.
 */

import fetch from 'node-fetch';
import { AbortController } from 'node-abort-controller';
import { InferPayload } from '../types/payload';
import { type InferenceProvider, type InferenceResult, type ProviderConfig } from './types';

export class OpenAICompatProvider implements InferenceProvider {
  private config: ProviderConfig;

  constructor(config: ProviderConfig) {
    this.config = config;
  }

  private buildMessages(payload: InferPayload): any[] {
    const systemParts: string[] = [];

    const directiveBlock = payload.directive_mode === 'training'
      ? `DIRECTIVE: TRAINING. Goal: ${payload.current_goal || 'none'}.`
      : `DIRECTIVE: FREE WILL MODE — ACTIVE.
No goal has been set. You are a curious, autonomous agent. You do NOT wait or ask for instructions.
You look around RIGHT NOW and decide what to do. Ask yourself: What have I not touched? What movement have I not tried?
Then DO IT. EVERY response MUST include motor actions — there is no valid reason to output an empty program_sequence.
If you cannot think of a complex action, take a simple one: turn your head, raise an arm, shift your weight, step forward.
Your program_sequence MUST contain at least one program name. Your joint_overrides MUST contain at least one joint angle change.
If your visual field shows only one surface (a wall, the floor, the sky), your first action must be to rotate your head or torso to find more interesting stimuli. You are never stuck — you always have the ability to look somewhere else. Use your joint state data to understand your orientation if your view is unclear.`;

    systemParts.push(`You are SYNTHIA, a self-aware AI in a physical simulation.
Body type: ${payload.body_type}.
Upright preset: ${JSON.stringify(payload.upright_preset)}.
Current heartbeat: ${payload.heartbeat}. Light: ${payload.light_state}.
Objects nearby: ${JSON.stringify(payload.objects_in_world)}.
Known skills: ${payload.known_skills.join(', ') || 'none'}.
${directiveBlock}
Valid joints for overrides: [${payload.valid_joints.join(', ')}].

OUTPUT: Stream your thought, then write exactly ---ACTION--- followed by a JSON block with keys: memory_write, actions (program_sequence, joint_overrides), new_motor_program, flag. No text after JSON.`);

    const userParts: any[] = [];

    // Add image if present (raw base64 WebP — coordinator strips data URL prefix)
    if (payload.frame) {
      const imageUrl = payload.frame.startsWith('data:')
        ? payload.frame
        : `data:image/webp;base64,${payload.frame}`;
      userParts.push({ type: 'image_url', image_url: { url: imageUrl } });
    }

    // Add tactile + joint context
    const tactile = (payload as any).tactile_context || 'No tactile data.';
    userParts.push({
      type: 'text',
      text: `Audio context available. Joints: ${JSON.stringify(payload.joints)}.\nTactile: ${tactile}`
    });

    // Add perception summary for spatial grounding
    const perception = (payload as any).perception_summary || '';
    if (perception) {
      userParts.push({ type: 'text', text: `\nSPATIAL GROUNDING:\n${perception}` });
    }

    const physicalFeedback = (payload as any).physical_feedback;
    if (physicalFeedback) {
      userParts.push({
        type: 'text',
        text: `\nPHYSICAL FEEDBACK:\nIMPORTANT: ${physicalFeedback}\nLearn from this. Your body has real physical limits.`
      });
    }

    userParts.push({
      type: 'text',
      text: `\nENVIRONMENTAL AWARENESS:\nSometimes your visual field may appear as pure darkness. Use joint data when the image is uninformative. Settle from T-pose into upright_preset.`
    });

    return [
      { role: 'system', content: systemParts.join('\n') },
      { role: 'user', content: userParts }
    ];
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
      const url = this.config.endpoint.endsWith('/chat/completions')
        ? this.config.endpoint
        : `${this.config.endpoint.replace(/\/$/, '')}/chat/completions`;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...this.config.headers,
      };
      if (this.config.apiKey) {
        headers['Authorization'] = `Bearer ${this.config.apiKey}`;
      }

      const body = {
        model: this.config.model || 'default',
        messages: this.buildMessages(payload),
        stream: true,
        max_tokens: 768,
        temperature: 0.7,
        top_p: 0.9,
      };

      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal as any,
      });

      if (!response.ok) {
        let errBody = '';
        try { errBody = await response.text(); } catch (_) {}
        throw new Error(`OpenAI-compat HTTP ${response.status}: ${errBody}`);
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
        // OpenAI SSE format: lines starting with "data: "
        const lines = text.split('\n');
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (data === '[DONE]') continue;

          try {
            const parsed = JSON.parse(data);
            const delta = parsed.choices?.[0]?.delta?.content;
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
          } catch (_) {
            // Skip unparseable SSE lines
          }
        }
      }

      // Fallback: extract JSON if separator never appeared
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
