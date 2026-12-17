'use client';

/**
 * Um evento do cadastro do empregador aberto no card "Empresa no eSocial":
 * o que ele faz, cada campo com a regra do leiaute (editável ou fixo), os erros do último
 * envio, o XML que vai agora e o último XML enviado. Envia só este evento.
 * Base de estudo: docs/modulos/esocial-leiautes.md.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';

const STATUS = {
  sucesso_201: { label: 'Aceito', cls: 'ok' },
  dispensado: { label: 'Já existe', cls: 'ok' },
  aguardando_101: { label: 'Processando', cls: 'warn' },
  erro: { label: 'Recusado', cls: 'err' },
};

const GENERICOS = [/^Lote processado \(201\), mas o evento foi rejeitado/, /^Conteudo do evento inválido\.?$/i];

/** O que fazer nos erros que já conhecemos (base: docs/modulos/esocial-leiautes.md §4). */
const O_QUE_FAZER = {
  1801: 'Informe o FAP 1,0000, salve e envie de novo.',
  1737: 'Apague o FAP (deixe vazio), salve e envie de novo.',
  247: 'Se o código já é um da lista do FPAS, o problema está no S-1000 que já existia no eSocial: ele está como Simples (classificação 01–04), que exige 0000. Corrija a classificação no S-1000 do eSocial (alteração) e envie de novo.',
};

/** Só a frase principal: corta "Ação sugerida…" e o caminho técnico do campo. */
function fraseCurta(msg) {
  return String(msg || '').split(/\s*A[çc][ãa]o sugerida:/i)[0].trim();
}

function errosUteis(erros) {
  const lista = (Array.isArray(erros) ? erros : [])
    .map((e) => ({
      codigo: e?.codigo || e?.cdResposta || null,
      msg: e?.msg || e?.descricao || e?.mensagem || (typeof e === 'string' ? e : ''),
      local: e?.localizacao || null,
    }))
    .filter((e) => e.msg && !GENERICOS.some((re) => re.test(e.msg)));
  const vistos = new Set();
  return lista.filter((e) => {
    const k = `${e.codigo}|${e.msg}`;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

/** Opções de um campo que depende de outro (Terceiros depende do FPAS). */
function opcoesDoCampo(c, valores) {
  if (!c.opcoesPor) return c.opcoes || [];
  const lista = c.opcoesPor[valores[c.dependeDe]] || [];
  const atual = valores[c.editavel];
  if (atual && !lista.some((o) => o.valor === atual)) {
    return [{ valor: atual, label: `${atual} (salvo — não vale para este FPAS)` }, ...lista];
  }
  return lista;
}

function valorInicial(campos) {
  return Object.fromEntries((campos || []).filter((c) => c.editavel).map((c) => [c.editavel, c.valor ?? '']));
}

export default function EsocialEventoCadastro({
  empresaId,
  passoId,
  competencia,
  modoOperacao,
  s1000Aceito,
  executando,
  versao,
  onFechar,
  onEnviar,
  onSalvo,
}) {
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [valores, setValores] = useState({});
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    if (!empresaId || !passoId) return;
    setCarregando(true);
    try {
      const res = await contabilService.getEsocialEventoCadastro(empresaId, passoId, { competencia, modoOperacao });
      setDados(res);
      setValores(valorInicial(res?.campos));
    } catch (e) {
      notificarToast(e.message || 'Não foi possível abrir o evento.', 'erro');
    } finally {
      setCarregando(false);
    }
  }, [competencia, empresaId, modoOperacao, passoId]);

  useEffect(() => {
    carregar();
  }, [carregar, versao]);

  const original = useMemo(() => valorInicial(dados?.campos), [dados]);
  const alterado = Object.keys(valores).some((k) => String(valores[k] ?? '') !== String(original[k] ?? ''));
  const situacao = dados?.situacao || null;
  const st = STATUS[situacao?.status] || { label: 'Pendente', cls: '' };
  const aceito = !!situacao?.concluido;
  const erros = errosUteis(situacao?.erros);
  const bloqueioS1000 = dados?.dependeDoS1000 && !s1000Aceito;

  async function salvar() {
    setSalvando(true);
    try {
      // iniValid sempre junto: salvar aqui também confirma os dados da empresa.
      const cfgIni = dados?.campos?.find((c) => c.tag === 'iniValid')?.valor;
      await contabilService.salvarEsocialEmpregadorConfig(empresaId, { iniValid: cfgIni, ...valores });
      notificarToast(`${dados.evento} · ${dados.titulo}: dados salvos.`);
      await carregar();
      onSalvo?.();
    } catch (e) {
      notificarToast(e.message || 'Não foi possível salvar.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  let motivoBloqueio = '';
  if (aceito) motivoBloqueio = 'Este evento já foi aceito pelo eSocial.';
  else if (bloqueioS1000) motivoBloqueio = 'Envie primeiro o S-1000 (Empregador): o eSocial recusa as outras tabelas sem ele.';
  else if (alterado) motivoBloqueio = 'Salve as alterações antes de enviar.';

  return (
    <section className="eso-evento" aria-label={dados ? `${dados.evento} ${dados.titulo}` : 'Evento do cadastro'}>
      <header className="eso-evento__head">
        <div>
          <h5>{dados ? `${dados.evento} — ${dados.titulo}` : 'Carregando evento…'}</h5>
          {dados?.objetivo && <p>{dados.objetivo}</p>}
        </div>
        <div className="eso-evento__head-acoes">
          {situacao && (
            <span className={`ui-badge${st.cls ? ` ui-badge--${st.cls}` : ''}`}>
              {st.label}{situacao.simulacao ? ' (simulação)' : ''}
            </span>
          )}
          <button type="button" className="fis-btn fis-btn--ghost" onClick={onFechar}>Fechar</button>
        </div>
      </header>

      {carregando && !dados && <div className="eso-monthly__message">Lendo o evento…</div>}

      {dados && (
        <>
          {situacao?.nrRecibo && (
            <p className="eso-evento__recibo">Recibo <code>{situacao.nrRecibo}</code>{dados.protocolo ? <> · protocolo <code>{dados.protocolo}</code></> : null}</p>
          )}

          {erros.length > 0 && (
            <div className="eso-evento__erros" role="alert">
              {erros.map((e, i) => (
                <p key={i} title={e.msg}>
                  <strong>Recusado{e.codigo ? ` (${e.codigo})` : ''}:</strong> {fraseCurta(e.msg)}
                  {O_QUE_FAZER[e.codigo] ? <><br /><strong>O que fazer:</strong> {O_QUE_FAZER[e.codigo]}</> : null}
                </p>
              ))}
            </div>
          )}

          <div className="eso-evento__campos">
            {dados.campos.map((c) => (
              <div className={`eso-evento__campo${c.editavel ? '' : ' eso-evento__campo--fixo'}`} key={`${c.tag}-${c.label}`}>
                <label htmlFor={`eso-${passoId}-${c.tag}`} title={`Campo do leiaute: ${c.tag}`}>
                  {c.label}
                </label>
                {c.editavel && c.tipo === 'opcao' ? (
                  <select
                    id={`eso-${passoId}-${c.tag}`}
                    className="ui-input"
                    value={valores[c.editavel] ?? ''}
                    disabled={aceito}
                    onChange={(e) => {
                      const novo = e.target.value;
                      setValores((v) => {
                        const prox = { ...v, [c.editavel]: novo };
                        // Campo dependente (Terceiros) inválido para o novo FPAS → primeira opção válida.
                        for (const dep of dados.campos.filter((x) => x.dependeDe === c.editavel && x.opcoesPor)) {
                          const lista = dep.opcoesPor[novo] || [];
                          if (!lista.some((o) => o.valor === prox[dep.editavel])) prox[dep.editavel] = lista[0]?.valor ?? '';
                        }
                        return prox;
                      });
                    }}
                  >
                    {opcoesDoCampo(c, valores).map((o) => <option key={o.valor} value={o.valor}>{o.label}</option>)}
                  </select>
                ) : c.editavel ? (
                  <input
                    id={`eso-${passoId}-${c.tag}`}
                    className="ui-input"
                    type={c.tipo === 'mes' ? 'month' : 'text'}
                    value={valores[c.editavel] ?? ''}
                    placeholder={c.mascara || ''}
                    disabled={aceito}
                    onChange={(e) => setValores((v) => ({ ...v, [c.editavel]: e.target.value }))}
                  />
                ) : (
                  <span className="eso-evento__fixo">{c.valor || '—'}</span>
                )}
                <small title={c.ajuda}>{String(c.ajuda || '').split(/(?<=\.)\s/)[0]}</small>
              </div>
            ))}
          </div>

          <details className="eso-evento__xml">
            <summary>Ver XML</summary>
            {dados.xmlErro ? <p className="eso-erro">{dados.xmlErro}</p> : <pre>{dados.xml}</pre>}
            {dados.xmlEnviado && (
              <>
                <p>Último enviado:</p>
                <pre>{dados.xmlEnviado}</pre>
              </>
            )}
          </details>

          <footer className="eso-evento__rodape">
            <small>{motivoBloqueio || (alterado ? '' : 'Confira os campos e envie só este evento.')}</small>
            <div className="eso-evento__head-acoes">
              {!aceito && (
                <button type="button" className="fis-btn fis-btn--ghost" disabled={!alterado || salvando} onClick={salvar}>
                  {salvando ? 'Salvando…' : 'Salvar'}
                </button>
              )}
              {!aceito && (
                <button
                  type="button"
                  className="fis-btn fis-btn--primary"
                  disabled={!!executando || !!motivoBloqueio}
                  title={motivoBloqueio}
                  onClick={() => onEnviar?.(passoId, `${dados.evento} — ${dados.titulo}`)}
                >
                  {executando === `enviar:${passoId}` ? 'Enviando…' : 'Enviar este evento'}
                </button>
              )}
            </div>
          </footer>
        </>
      )}
    </section>
  );
}
