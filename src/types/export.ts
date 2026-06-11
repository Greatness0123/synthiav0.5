/**
 * Types for data export.
 */

export type ExportFormat = 'LeRobot' | 'JSONL' | 'CSV';

export interface ExportConfig {
  format: ExportFormat;
  includeVisuals: boolean;
  includeMemories: boolean;
  includeThoughts: boolean;
}
