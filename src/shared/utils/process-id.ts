/** Phase process ids used by the frontend are `<prefix>_<projectId>` (1 project = 1 process per phase). */
export const stripPhaseProcessPrefix = (processId: string): string =>
  processId.replace(/^(?:ip_|qa_|de_|sy_|rp_|sp_)/, '');
