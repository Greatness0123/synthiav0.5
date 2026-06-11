/**
 * Handles endpoint disconnection and retry with exponential backoff.
 */

export type ConnectionStatus = 'connected' | 'error' | 'reconnecting';

export class ReconnectionManager {
  private status: ConnectionStatus = 'connected';
  private retryCount: number = 0;
  private maxDelay: number = 30000;
  private baseDelay: number = 10000;
  private onStatusChange: (status: ConnectionStatus, message?: string) => void;

  constructor(onStatusChange: (status: ConnectionStatus, message?: string) => void) {
    this.onStatusChange = onStatusChange;
  }

  handleFailure(error: any): void {
    if (this.status === 'error') return;

    this.status = 'error';
    this.onStatusChange('error', error.message || 'Connection failed');
    this.startRetrying();
  }

  private startRetrying(): void {
    this.status = 'reconnecting';
    this.onStatusChange('reconnecting', `Attempting to reconnect... (Attempt ${this.retryCount + 1})`);

    const delay = Math.min(this.baseDelay * Math.pow(1.5, this.retryCount), this.maxDelay);

    setTimeout(async () => {
      // In this system, the "reconnect" is just setting status back to connected
      // so the next fetch attempt can proceed. The actual "ping" happens in inferenceClient.
      this.retryCount++;
      // We don't actually know if it works until the next inference call,
      // but we signal that we are ready to try again.
      this.status = 'connected';
      this.onStatusChange('connected', 'Ready to retry connection');
    }, delay);
  }

  reset(): void {
    this.status = 'connected';
    this.retryCount = 0;
  }
}
