/**
 * Pastas dos arquivos do escritório (logo, PDFs do eSocial).
 *
 * Tudo o que é do cliente fica em backend/storage/, que o Git ignora.
 * backend/data/ é só do código (leis, tabelas). Backup = banco + backend/storage/.
 */
const fs = require('fs');
const path = require('path');

const BACKEND = path.join(__dirname, '..');
const STORAGE = path.join(BACKEND, 'storage');

function pastaMarcaEscritorio() {
  return path.join(STORAGE, 'marca-escritorio');
}

function pastaEsocialDctfweb() {
  return process.env.ESOCIAL_STORAGE_DIR || path.join(STORAGE, 'esocial-dctfweb');
}

/** Lugar antigo → lugar novo. Só move o que ainda não existe no destino. */
const PASTAS_ANTIGAS = [
  { antiga: path.join(BACKEND, 'data', 'marca-escritorio'), nova: pastaMarcaEscritorio },
  { antiga: path.join(BACKEND, 'data', 'esocial', 'dctfweb'), nova: pastaEsocialDctfweb },
];

function moverConteudo(origem, destino) {
  let movidos = 0;
  fs.mkdirSync(destino, { recursive: true });
  for (const nome of fs.readdirSync(origem)) {
    if (nome === '.gitkeep') continue;
    const de = path.join(origem, nome);
    const para = path.join(destino, nome);
    if (!fs.existsSync(para)) {
      fs.renameSync(de, para);
      movidos += 1;
    } else if (fs.statSync(de).isDirectory() && fs.statSync(para).isDirectory()) {
      movidos += moverConteudo(de, para);
    }
  }
  return movidos;
}

/** Chamado na subida do servidor: instalações antigas passam para backend/storage/. */
function migrarPastasAntigas() {
  for (const { antiga, nova } of PASTAS_ANTIGAS) {
    try {
      if (!fs.existsSync(antiga)) continue;
      const destino = nova();
      if (path.resolve(destino) === path.resolve(antiga)) continue;
      const movidos = moverConteudo(antiga, destino);
      if (movidos > 0) console.log(`[storage] ${movidos} item(ns) movido(s) de ${antiga} para ${destino}`);
    } catch (err) {
      console.error(`[storage] não consegui mover ${antiga}: ${err.message}`);
    }
  }
}

module.exports = { pastaMarcaEscritorio, pastaEsocialDctfweb, migrarPastasAntigas };
