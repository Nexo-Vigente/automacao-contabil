'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

const VERSAO = process.env.NEXT_PUBLIC_VERSAO_SISTEMA || '';
const ULTIMA_VERSAO_URL = 'https://api.github.com/repos/Nexo-Vigente/automacao-contabil/releases/latest';
const DIARIO_URL = 'https://github.com/Nexo-Vigente/automacao-contabil/blob/main/ATUALIZACOES.md';
const CHAVE = 'nexo_ultima_versao';
const CHAVE_AVISADA = 'nexo_versao_avisada';
const VALIDADE_MS = 12 * 60 * 60 * 1000;

function numeros(versao) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(versao || '').trim());
  return m ? m.slice(1).map(Number) : null;
}

export function ehMaisNova(candidata, atual) {
  const a = numeros(candidata);
  const b = numeros(atual);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

// Só lê o número público da última versão. Nenhum dado do escritório é enviado.
// Sem internet ou com o GitHub fora do ar, o rodapé mostra apenas a versão instalada.
async function buscarUltimaVersao() {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE) || 'null');
    if (salvo && Date.now() - salvo.em < VALIDADE_MS) return salvo.versao;
  } catch { /* guarda local indisponível: consulta de novo */ }
  let versao = null;
  try {
    const res = await fetch(ULTIMA_VERSAO_URL, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) versao = numeros((await res.json()).tag_name)?.join('.') || null;
  } catch { /* sem conexão */ }
  try {
    localStorage.setItem(CHAVE, JSON.stringify({ versao, em: Date.now() }));
  } catch { /* guarda local indisponível */ }
  return versao;
}

// A janelinha aparece uma vez por versão. Depois de fechada, fica só o aviso do rodapé.
function jaAvisada(versao) {
  try {
    return localStorage.getItem(CHAVE_AVISADA) === versao;
  } catch {
    return false;
  }
}

function marcarAvisada(versao) {
  try {
    localStorage.setItem(CHAVE_AVISADA, versao);
  } catch { /* guarda local indisponível */ }
}

export default function VersaoSistema() {
  const [nova, setNova] = useState(null);
  const [janela, setJanela] = useState(false);

  useEffect(() => {
    if (!VERSAO) return undefined;
    let ativo = true;
    buscarUltimaVersao().then((versao) => {
      if (!ativo || !ehMaisNova(versao, VERSAO)) return;
      setNova(versao);
      setJanela(!jaAvisada(versao));
    });
    return () => { ativo = false; };
  }, []);

  function fecharJanela() {
    marcarAvisada(nova);
    setJanela(false);
  }

  if (!VERSAO) return null;
  return (
    <>
      {nova && janela ? createPortal(
        <section className="aviso-versao" role="status" aria-label="Versão nova disponível">
          <strong className="aviso-versao__titulo">Saiu a versão {nova} da Nexo</strong>
          <p className="aviso-versao__texto">A sua é a {VERSAO}. Veja o que mudou e como atualizar.</p>
          <div className="aviso-versao__acoes">
            <button type="button" className="aviso-versao__botao" onClick={fecharJanela}>Depois</button>
            <a className="aviso-versao__botao aviso-versao__botao--principal" href={DIARIO_URL} target="_blank" rel="noopener noreferrer" onClick={fecharJanela}>Ver o que mudou</a>
          </div>
        </section>,
        document.body
      ) : null}
      {nova ? (
        <a className="platform-statusbar__item platform-statusbar__link platform-statusbar__nova" href={DIARIO_URL} target="_blank" rel="noopener noreferrer">
          Saiu a versão {nova}
        </a>
      ) : null}
      <a className="platform-statusbar__item platform-statusbar__link" href={DIARIO_URL} target="_blank" rel="noopener noreferrer" title="Ver o que mudou em cada versão">
        Versão {VERSAO}
      </a>
    </>
  );
}
