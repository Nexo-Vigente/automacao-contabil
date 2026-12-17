/**
 * Registro de conversas do Consultor — log JSONL pra AUDITORIA e MELHORIA.
 *
 * O quê: grava cada troca (pergunta + resposta + ferramentas usadas + tokens) numa
 *        linha JSON, em backend/logs/consultor/{escritorio}-{AAAA-MM-DD}.jsonl.
 * Por quê: dá pra revisar o que perguntaram, ver se a BUSCA trouxe a fonte certa e
 *          ir afinando as ferramentas/prompt. (A persistência em banco + sessões
 *          vem na Fase 5 — ver docs/modulos/consultor.md §4.)
 *
 * 🔒 Contém dado de cliente → fica em logs/ (gitignored), nunca vai pro git.
 * Nunca derruba a resposta: qualquer erro de escrita é engolido.
 */

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'logs', 'consultor');

/**
 * @param {object} e
 * @param {string} e.escritorioSlug - slug do tenant (isola o arquivo por escritório).
 * @param {string} [e.escritorioNome]
 * @param {string} [e.usuario] - email de quem perguntou.
 * @param {string} e.pergunta
 * @param {string} e.resposta
 * @param {Array<{nome:string,input:object,saida:string}>} [e.ferramentas]
 * @param {object} [e.tokens] - { entrada, saida }
 */
function registrar(e) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const slug = String(e.escritorioSlug || 'sem-tenant').replace(/[^a-z0-9_-]/gi, '') || 'sem-tenant';
    const dia = new Date().toISOString().slice(0, 10);
    const arquivo = path.join(DIR, `${slug}-${dia}.jsonl`);
    const linha = JSON.stringify({ ts: new Date().toISOString(), ...e }) + '\n';
    fs.appendFile(arquivo, linha, () => {});
  } catch (_) {
    /* log nunca pode quebrar a resposta */
  }
}

module.exports = { registrar };
