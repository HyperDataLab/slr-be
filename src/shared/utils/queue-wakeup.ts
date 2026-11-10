export type QueueName = 'slr-artifact-generation' | 'paper-ai-analysis' | 'paper-reference-extraction';
export interface QueueWakeup {
  key: string;
  token?: string;
}

const listeners = new Map<QueueName, Set<(wakeup: QueueWakeup) => void>>();

/** Notify queue workers in this API process that a job was queued. */
export function subscribeToQueueWakeup(queue: QueueName, listener: (wakeup: QueueWakeup) => void): () => void {
  const queueListeners = listeners.get(queue) ?? new Set<(wakeup: QueueWakeup) => void>();
  queueListeners.add(listener);
  listeners.set(queue, queueListeners);
  return () => {
    queueListeners.delete(listener);
    if (!queueListeners.size) listeners.delete(queue);
  };
}

export function wakeQueue(queue: QueueName, key: string, token?: string): void {
  for (const listener of listeners.get(queue) ?? []) listener({ key, ...(token ? { token } : {}) });
}
