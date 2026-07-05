/**
 * Dataset export logic (LeRobot and JSONL formats).
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import fetch from 'node-fetch';
import { ExportConfig } from './types/export';
import * as fs from 'fs';
import * as path from 'path';
import { tableFromArrays, tableToIPC } from 'apache-arrow';
import ffmpegStatic from 'ffmpeg-static';
import ffmpeg from 'fluent-ffmpeg';
import JSZip from 'jszip';

ffmpeg.setFfmpegPath(ffmpegStatic!);

export class DatasetExporter {
  private supabase: SupabaseClient;

  constructor(supabaseUrl: string, supabaseKey: string) {
    this.supabase = createClient(supabaseUrl, supabaseKey);
  }

  async export(config: ExportConfig, onProgress: (percent: number, rows: number) => void): Promise<{ filename: string, rows: number, sizeBytes: number }> {
    const timestamp = Date.now();
    const exportDir = `./exports/synthia_export_${timestamp}`;
    fs.mkdirSync(exportDir, { recursive: true });

    // 1. Query memories
    let query = this.supabase.from('memories').select('*').in('agent_id', config.agentIds);

    if (config.scope === 'date_range') {
      if (config.dateFrom) query = query.gte('created_at', config.dateFrom);
      if (config.dateTo) query = query.lte('created_at', config.dateTo);
    } else if (config.scope === 'session') {
      if (config.sessionIds) query = query.in('session_id', config.sessionIds);
    } else if (config.scope === 'heartbeat_range') {
      if (config.heartbeatFrom) query = query.gte('heartbeat', config.heartbeatFrom);
      if (config.heartbeatTo) query = query.lte('heartbeat', config.heartbeatTo);
    }

    if (config.includeTiers) query = query.in('tier', config.includeTiers);
    if (config.excludeInjected) query = query.not('injected', 'eq', true);
    if (config.successfulOnly) query = query.neq('outcome', 'failure'); // Simplistic
    if (config.minReward !== undefined) query = query.gte('reward_signal', config.minReward);

    const { data: memories, error } = await query.order('created_at', { ascending: true });
    if (error) throw error;
    if (!memories || memories.length === 0) throw new Error('No memories found matching criteria');

    onProgress(10, memories.length);

    if (config.format === 'lerobot') {
      await this.exportLeRobot(memories, exportDir, onProgress);
    } else if (config.format === 'jsonl') {
      await this.exportJSONL(memories, exportDir);
    } else if (config.format === 'csv') {
      await this.exportCSV(memories, exportDir);
    }

    // Zip
    const zip = new JSZip();
    this.addDirectoryToZip(zip, exportDir, exportDir);
    const content = await zip.generateAsync({ type: 'nodebuffer' });
    const zipFilename = `synthia_export_${timestamp}.zip`;
    const zipPath = `./exports/${zipFilename}`;
    fs.writeFileSync(zipPath, content);

    // Cleanup exportDir
    fs.rmSync(exportDir, { recursive: true, force: true });

    const stats = fs.statSync(zipPath);

    return {
      filename: zipFilename,
      rows: memories.length,
      sizeBytes: stats.size
    };
  }

  private async exportLeRobot(memories: any[], exportDir: string, onProgress: (p: number, r: number) => void) {
    const dataDir = path.join(exportDir, 'data');
    const videoDir = path.join(exportDir, 'videos');
    const metaDir = path.join(exportDir, 'meta');
    fs.mkdirSync(dataDir);
    fs.mkdirSync(videoDir);
    fs.mkdirSync(metaDir);

    // Assemble Parquet data
    const observationJoints: number[][] = [];
    const actionJoints: number[][] = [];
    const rewards: number[] = [];

    const frameFiles: string[] = [];

    for (let i = 0; i < memories.length; i++) {
      const m = memories[i];
      // Joint states
      try {
        const jointState = JSON.parse(m.joint_state_summary);
        observationJoints.push(Object.values(jointState) as number[]);
      } catch {
        observationJoints.push([]);
      }

      // Actions
      try {
        const action = m.action_taken;
        actionJoints.push(Object.values(action.joint_overrides || {}) as number[]);
      } catch {
        actionJoints.push([]);
      }

      rewards.push(m.reward_signal || 0);

      // Download frames (WebP format from Supabase storage)
      if (m.frame_url) {
        const framePath = path.join(videoDir, `frame_${String(i).padStart(6, '0')}.webp`);
        const res = await fetch(m.frame_url);
        const buffer = await res.arrayBuffer();
        fs.writeFileSync(framePath, Buffer.from(buffer));
        frameFiles.push(framePath);
      }

      if (i % 10 === 0) onProgress(10 + Math.floor((i / memories.length) * 80), memories.length);
    }

    // Write Parquet
    const table = tableFromArrays({
      observation_joints: observationJoints,
      action_joints: actionJoints,
      reward: rewards
    });
    fs.writeFileSync(path.join(dataDir, 'chunk_000.parquet'), tableToIPC(table));

    // Stitch video
    if (frameFiles.length > 0) {
      await new Promise((resolve, reject) => {
        ffmpeg()
          .input(path.join(videoDir, 'frame_%06d.webp'))
          .inputFPS(1) // 1 frame per second for step-by-step view
          .output(path.join(videoDir, 'observation.mp4'))
          .on('end', resolve)
          .on('error', reject)
          .run();
      });
      // Remove frames after stitching
      frameFiles.forEach(f => fs.unlinkSync(f));
    }

    // Meta
    const info = {
      schema_version: '1.0',
      fps: 0.5,
      total_frames: memories.length,
      features: {
         observation_joints: { shape: [observationJoints[0]?.length || 0] },
         action_joints: { shape: [actionJoints[0]?.length || 0] }
      }
    };
    fs.writeFileSync(path.join(metaDir, 'info.json'), JSON.stringify(info, null, 2));

    const stats = {
      observation_joints: { mean: observationJoints[0]?.length ? 0 : 0, std: 0, count: memories.length },
      action_joints: { mean: actionJoints[0]?.length ? 0 : 0, std: 0, count: memories.length },
      reward: { mean: rewards.reduce((a, b) => a + b, 0) / Math.max(rewards.length, 1), std: 0, count: rewards.length },
    };
    fs.writeFileSync(path.join(metaDir, 'stats.json'), JSON.stringify(stats, null, 2));

    const tasks = memories.map((m, i) =>
      JSON.stringify({ task_index: i, task: m.visual_description || 'embodiment_step' })
    );
    fs.writeFileSync(path.join(metaDir, 'tasks.jsonl'), tasks.join('\n'));
  }

  private async exportCSV(memories: any[], exportDir: string) {
    const header = 'heartbeat,tier,thought,action_json,outcome,reward,session_id\n';
    const rows = memories.map((m) => {
      const actionJson = JSON.stringify(m.action_taken || {}).replace(/"/g, '""');
      const thought = (m.thought || '').replace(/"/g, '""');
      const outcome = m.outcome || '';
      return `${m.heartbeat},${m.tier},"${thought}","${actionJson}",${outcome},${m.reward_signal ?? 0},${m.session_id ?? ''}`;
    });
    fs.writeFileSync(path.join(exportDir, 'export.csv'), header + rows.join('\n'));
  }

  private async exportJSONL(memories: any[], exportDir: string) {
    const lines = memories.map(m => {
      return JSON.stringify({
        session_id: m.session_id ?? null,
        messages: [
          { role: 'system', content: 'You are SYNTHIA, an AI embodiment.' },
          { role: 'user', content: `${m.visual_description} Audio: ${m.audio_state}` },
          { role: 'assistant', content: `${m.thought}---ACTION---${JSON.stringify({ actions: m.action_taken, memory_write: { tier: m.tier, summary: m.visual_description } })}` }
        ]
      });
    });
    fs.writeFileSync(path.join(exportDir, 'data.jsonl'), lines.join('\n'));
  }

  private addDirectoryToZip(zip: JSZip, rootPath: string, currentPath: string) {
    const files = fs.readdirSync(currentPath);
    for (const file of files) {
      const filePath = path.join(currentPath, file);
      const stats = fs.statSync(filePath);
      if (stats.isDirectory()) {
        this.addDirectoryToZip(zip, rootPath, filePath);
      } else {
        const relativePath = path.relative(rootPath, filePath);
        zip.file(relativePath, fs.readFileSync(filePath));
      }
    }
  }
}
