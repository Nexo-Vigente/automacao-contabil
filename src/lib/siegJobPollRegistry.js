/**
 * Registra os jobIds já consultados pelo modal ou lote montado.
 * O SiegJobWatcher só polia sessões vivas cujo jobId NÃO está aqui (evita double poll).
 */
const polled = new Set();

export function registrarPollSiegJob(jobId) {
  if (!jobId) return;
  polled.add(String(jobId));
}

export function liberarPollSiegJob(jobId) {
  if (!jobId) return;
  polled.delete(String(jobId));
}

export function siegJobSendoPolled(jobId) {
  if (!jobId) return false;
  return polled.has(String(jobId));
}
