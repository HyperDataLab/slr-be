export type QueueName = 'slr-artifact-generation' | 'paper-ai-analysis' | 'paper-reference-extraction';

const listeners = new Map<QueueName, Set<() => void>>();

/** Notify queue workers in this API process that a job was queued. */
export function subscribeToQueueWakeup(queue: QueueName, listener: () => void): () => void {
  const queueListeners = listeners.get(queue) ?? new Set<() => void>();
  queueListeners.add(listener);
  listeners.set(queue, queueListeners);
  return () => {
    queueListeners.delete(listener);
    if (!queueListeners.size) listeners.delete(queue);
  };
}

export function wakeQueue(queue: QueueName): void {
  for (const listener of listeners.get(queue) ?? []) listener();
}
