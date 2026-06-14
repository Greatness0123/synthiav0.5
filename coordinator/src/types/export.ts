// Kept in sync with frontend/src/types — update both if schema changes

export type ExportFormat = 'LeRobot' | 'JSONL' | 'CSV';

export interface ExportConfig {
  format: 'lerobot' | 'jsonl' | 'csv'
  agentIds: string[]
  scope: 'all' | 'date_range' | 'session' | 'heartbeat_range'
  dateFrom?: string        // ISO string
  dateTo?: string          // ISO string
  sessionIds?: string[]
  heartbeatFrom?: number
  heartbeatTo?: number
  includeTiers: (1 | 2 | 3)[]
  includeFrames: boolean
  excludeInjected: boolean
  successfulOnly: boolean
  minReward?: number
}
