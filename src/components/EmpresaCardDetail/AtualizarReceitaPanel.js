'use client';

import { useMemo, useRef, useState } from 'react';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';

/**
 * Atualizar cadastro pela Receita: consulta o CNPJ de novo, mostra só o que mudou
 * e aplica o que o contador marcar. Nada é gravado sem o clique em "Aplicar".
 *
 * Regras:
 * - campo vazio na Receita nunca apaga dado do cadastro;
 * - regime tributário da carteira e nº da pasta não são tocados;
 * - sócio novo na Receita entra no QSA; sócio que saiu é só avisado (pode ter eSocial/pró-labore).
 */

const FONTES = [
  { id: 'brasilapi', label: 'BrasilAPI', nota: 'Grátis. Base aberta da Receita — alteração recente pode levar semanas para aparecer.' },
  { id: 'cnpja', label: 'CNPJá tempo real', nota: 'Dados do dia. Consome crédito do CNPJá.' },
  { id: 'pdf', label: 'Cartão CNPJ (PDF)', nota: 'Grátis e exato: baixe o comprovante no site da Receita e envie aqui.' },
];

const soDig = (v) => String(v ?? '').replace(/\D/g, '');
// Texto comparado sem acento, caixa, espaço ou pontuação: "SAO PAULO" = "São Paulo", "MICRO EMPRESA" = "Microempresa".
const txt = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const TIPOS_LOGRADOURO = ['AVENIDA', 'AV', 'RUA', 'R', 'ESTRADA', 'RODOVIA', 'ALAMEDA', 'TRAVESSA', 'PRACA', 'LARGO', 'VIA', 'VILA', 'TRAV', 'AL', 'ROD', 'EST'];
/** CNPJá devolve "Avenida Israel Fonseca"; BrasilAPI separa tipo ("AVENIDA") e nome ("ISRAEL FONSECA"). */
function mesmoLogradouro(atual, novo, tipoAtual) {
  const a = txt(atual);
  const n = txt(novo);
  if (!a || a === n) return a === n;
  if (txt(tipoAtual) && n === txt(tipoAtual) + a) return true;
  return TIPOS_LOGRADOURO.some((t) => n === t + a);
}
const nomeChave = txt;

function dataIso(v) {
  if (!v) return '';
  const s = String(v);
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return s.slice(0, 10);
}

function fmtData(v) {
  const iso = dataIso(v);
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso || '—');
}

const simNao = (v) => (v ? 'Sim' : 'Não');

/** Campos simples comparados: [chave no cadastro, rótulo, leitor da Receita, normalizador, exibição]. */
const CAMPOS = [
  ['razao_social', 'Razão social', (r) => r.razao_social, txt],
  ['nome_fantasia', 'Nome fantasia', (r) => r.nome_fantasia, txt],
  ['descricao_situacao_cadastral', 'Situação cadastral', (r) => r.descricao_situacao_cadastral, txt],
  ['natureza_juridica', 'Natureza jurídica', (r) => r.natureza_juridica, txt],
  ['porte', 'Porte', (r) => r.porte, txt],
  ['capital_social', 'Capital social', (r) => r.capital_social, (v) => (v == null || v === '' ? '' : Number(v).toFixed(2)),
    (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))],
  ['data_inicio_atividade', 'Início da atividade', (r) => r.data_inicio_atividade, dataIso, fmtData],
  ['cnae_fiscal', 'CNAE principal', (r) => r.cnae_fiscal, (v) => soDig(v).padStart(7, '0').slice(0, 7)],
  ['cnae_fiscal_descricao', 'Descrição do CNAE principal', (r) => r.cnae_fiscal_descricao, txt],
  ['cep', 'CEP', (r) => r.cep, soDig],
  ['tipo_logradouro', 'Tipo de logradouro', (r) => r.descricao_tipo_de_logradouro || r.tipo_logradouro, txt],
  ['logradouro', 'Logradouro', (r) => r.logradouro, txt],
  ['numero', 'Número', (r) => r.numero, txt],
  ['complemento', 'Complemento', (r) => r.complemento, txt],
  ['bairro', 'Bairro', (r) => r.bairro, txt],
  ['municipio', 'Município', (r) => r.municipio, txt],
  ['uf', 'UF', (r) => r.uf, txt],
  ['codigo_municipio_ibge', 'Código IBGE', (r) => r.codigo_municipio_ibge, soDig],
  ['ddd_telefone_1', 'Telefone 1', (r) => r.ddd_telefone_1, soDig],
  ['email', 'E-mail', (r) => r.email, (v) => String(v ?? '').trim().toLowerCase()],
];

const CAMPOS_BOOL = [
  ['opcao_pelo_simples', 'Opção pelo Simples', (r) => r.opcao_pelo_simples],
  ['opcao_pelo_mei', 'Opção pelo MEI', (r) => r.opcao_pelo_mei],
];

const CAMPOS_DATA_SIMPLES = [
  ['data_opcao_simples', 'Data opção Simples', (r) => r.data_opcao_pelo_simples ?? r.data_opcao_simples],
  ['data_exclusao_simples', 'Data exclusão Simples', (r) => r.data_exclusao_do_simples ?? r.data_exclusao_simples],
];

function listaCnaes(lista) {
  return (Array.isArray(lista) ? lista : [])
    .map((c) => ({ codigo: soDig(c?.codigo).padStart(7, '0').slice(0, 7), descricao: c?.descricao || '' }))
    .filter((c) => soDig(c.codigo) && Number(c.codigo) > 0);
}

/** Monta a lista de diferenças entre o cadastro e a resposta da Receita. */
export function compararComReceita(empresa, receita) {
  const itens = [];

  for (const [chave, label, ler, norm, exibir] of CAMPOS) {
    const novo = ler(receita);
    if (novo == null || String(novo).trim() === '') continue; // Receita vazia não apaga cadastro
    const atual = empresa?.[chave];
    if (norm(atual) === norm(novo)) continue;
    if (chave === 'logradouro' && mesmoLogradouro(atual, novo, empresa?.tipo_logradouro)) continue;
    // Telefone sem número (só DDD) é dado incompleto da fonte — não substitui o cadastro.
    if (chave.startsWith('ddd_telefone') && soDig(novo).length < 10) continue;
    const mostra = exibir || ((v) => (v == null || String(v).trim() === '' ? '—' : String(v)));
    itens.push({
      id: chave, grupo: 'campo', label,
      antes: mostra(atual), depois: mostra(novo),
      aplicar: (d) => ({ ...d, [chave]: chave === 'cep' ? soDig(novo) : (chave === 'data_inicio_atividade' ? dataIso(novo) : novo) }),
    });
  }

  for (const [chave, label, ler] of CAMPOS_BOOL) {
    const novo = ler(receita);
    if (novo == null) continue;
    if (!!empresa?.[chave] === !!novo) continue;
    itens.push({
      id: chave, grupo: 'campo', label, antes: simNao(empresa?.[chave]), depois: simNao(novo),
      aplicar: (d) => ({ ...d, [chave]: !!novo }),
    });
  }

  for (const [chave, label, ler] of CAMPOS_DATA_SIMPLES) {
    const novo = ler(receita);
    if (!novo) continue;
    if (dataIso(empresa?.[chave]) === dataIso(novo)) continue;
    itens.push({
      id: chave, grupo: 'campo', label, antes: fmtData(empresa?.[chave]), depois: fmtData(novo),
      aplicar: (d) => ({ ...d, [chave]: dataIso(novo) }),
    });
  }

  // CNAEs secundários — a lista da Receita substitui a do cadastro.
  if (Array.isArray(receita?.cnaes_secundarios)) {
    const atuais = listaCnaes(empresa?.cnaes_secundarios);
    const novos = listaCnaes(receita.cnaes_secundarios);
    const setAtual = new Set(atuais.map((c) => c.codigo));
    const setNovo = new Set(novos.map((c) => c.codigo));
    const entram = novos.filter((c) => !setAtual.has(c.codigo));
    const saem = atuais.filter((c) => !setNovo.has(c.codigo));
    if (entram.length || saem.length) {
      itens.push({
        id: 'cnaes_secundarios', grupo: 'cnae', label: 'CNAEs secundários',
        entram, saem,
        // Mesmo formato da BrasilAPI (código numérico), como o cadastro original.
        aplicar: (d) => ({ ...d, cnaes_secundarios: novos.map((c) => ({ codigo: Number(c.codigo), descricao: c.descricao })) }),
      });
    }
  }

  // QSA — só acrescenta quem entrou; quem saiu é aviso (pode ter pró-labore/eSocial).
  if (Array.isArray(receita?.qsa)) {
    const atuais = Array.isArray(empresa?.qsa) ? empresa.qsa : [];
    const chavesAtuais = new Set(atuais.map((s) => nomeChave(s?.nome_socio || s?.nome)));
    const chavesNovas = new Set(receita.qsa.map((s) => nomeChave(s?.nome_socio || s?.nome)));
    const entram = receita.qsa.filter((s) => !chavesAtuais.has(nomeChave(s?.nome_socio || s?.nome)));
    const saem = atuais.filter((s) => !chavesNovas.has(nomeChave(s?.nome_socio || s?.nome)));
    if (entram.length) {
      itens.push({
        id: 'qsa_entram', grupo: 'qsa', label: 'Sócios novos na Receita',
        entram: entram.map((s) => ({ codigo: s.qualificacao_socio || 'Sócio', descricao: s.nome_socio || s.nome })),
        aplicar: (d) => ({
          ...d,
          qsa: [
            ...(Array.isArray(d.qsa) ? d.qsa : []),
            ...entram.map((s) => ({
              nome_socio: s.nome_socio || s.nome || '',
              qualificacao_socio: s.qualificacao_socio || 'Sócio',
              data_entrada_sociedade: dataIso(s.data_entrada_sociedade),
              cnpj_cpf_do_socio: s.cnpj_cpf_do_socio || '',
              faixa_etaria: s.faixa_etaria || '',
              nome_representante_legal: s.nome_representante_legal || '',
              qualificacao_representante_legal: s.qualificacao_representante_legal || '',
              pais: s.pais || 'BRASIL',
            })),
          ],
        }),
      });
    }
    if (saem.length) {
      itens.push({
        id: 'qsa_saem', grupo: 'aviso', label: 'Sócios que não aparecem mais na Receita',
        saem: saem.map((s) => ({ codigo: s.qualificacao_socio || 'Sócio', descricao: s.nome_socio || s.nome })),
        aplicar: null,
      });
    }
  }

  return itens;
}

export default function AtualizarReceitaPanel({ empresa, onAplicar, onFechar }) {
  const [fonte, setFonte] = useState('brasilapi');
  const [consultando, setConsultando] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [receita, setReceita] = useState(null);
  const [erro, setErro] = useState('');
  const [marcados, setMarcados] = useState({});
  const pdfRef = useRef(null);

  const diferencas = useMemo(
    () => (receita ? compararComReceita(empresa, receita) : []),
    [empresa, receita],
  );

  function receber(dados) {
    const cnpjRet = soDig(dados?.cnpj);
    if (cnpjRet && cnpjRet !== soDig(empresa?.cnpj)) {
      setReceita(null);
      setErro(`O documento é do CNPJ ${cnpjRet}, não desta empresa.`);
      return;
    }
    setReceita(dados);
    const itens = compararComReceita(empresa, dados);
    setMarcados(Object.fromEntries(itens.filter((i) => i.aplicar).map((i) => [i.id, true])));
  }

  async function consultar() {
    setErro('');
    setReceita(null);
    setConsultando(true);
    try {
      receber(await contabilService.consultarCNPJ(soDig(empresa.cnpj), { fonte_cnpj: fonte }));
    } catch (e) {
      setErro(e.message || 'Não foi possível consultar a Receita.');
    } finally {
      setConsultando(false);
    }
  }

  async function lerPdf(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.type && file.type !== 'application/pdf') { setErro('Envie o Cartão CNPJ em PDF.'); return; }
    if (file.size > 5 * 1024 * 1024) { setErro('PDF muito grande (máx. 5 MB).'); return; }
    setErro('');
    setReceita(null);
    setConsultando(true);
    try {
      const base64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] || '');
        r.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
        r.readAsDataURL(file);
      });
      receber(await contabilService.consultarCnpjPdf(base64, file.name));
    } catch (err) {
      setErro(err.message || 'Não foi possível ler o Cartão CNPJ.');
    } finally {
      setConsultando(false);
    }
  }

  async function aplicar() {
    const escolhidos = diferencas.filter((d) => d.aplicar && marcados[d.id]);
    if (!escolhidos.length) return;
    let novo = { ...empresa };
    for (const item of escolhidos) novo = item.aplicar(novo);
    setAplicando(true);
    try {
      await onAplicar(novo);
      notificarToast(`Cadastro atualizado pela Receita: ${escolhidos.length} ${escolhidos.length === 1 ? 'item' : 'itens'}.`);
      onFechar?.();
    } catch {
      /* erro exibido pelo pai */
    } finally {
      setAplicando(false);
    }
  }

  const fonteAtual = FONTES.find((f) => f.id === fonte);
  const qtdMarcados = diferencas.filter((d) => d.aplicar && marcados[d.id]).length;

  return (
    <section className="empresa-config-card empresa-receita-sync">
      <header className="empresa-config-card__head">
        <h2 className="empresa-config-card__title">Atualizar pela Receita</h2>
        <div className="empresa-config-card__actions">
          <button type="button" className="ui-btn-ghost empresa-config-card__btn" onClick={onFechar} disabled={aplicando}>
            Fechar
          </button>
          {receita && diferencas.some((d) => d.aplicar) && (
            <button
              type="button"
              className="ui-btn-primary empresa-config-card__btn"
              onClick={aplicar}
              disabled={aplicando || !qtdMarcados}
            >
              {aplicando ? 'Aplicando…' : `Aplicar ${qtdMarcados} ${qtdMarcados === 1 ? 'alteração' : 'alterações'}`}
            </button>
          )}
        </div>
      </header>
      <p className="empresa-config-card__hint">
        Consulta o CNPJ de novo e mostra só o que mudou. Você escolhe o que aplicar; nada é gravado antes disso.
        Regime da carteira e nº da pasta não são alterados.
      </p>

      <div className="empresa-config-card__body">
        <div className="empresa-receita-sync__fontes">
          {FONTES.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`empresa-receita-sync__fonte${fonte === f.id ? ' is-selected' : ''}`}
              onClick={() => { setFonte(f.id); setErro(''); }}
              disabled={consultando}
            >
              {f.label}
            </button>
          ))}
          {fonte === 'pdf' ? (
            <>
              <input ref={pdfRef} type="file" accept="application/pdf" hidden onChange={lerPdf} />
              <button type="button" className="ui-btn-primary empresa-config-card__btn" onClick={() => pdfRef.current?.click()} disabled={consultando}>
                {consultando ? 'Lendo PDF…' : 'Enviar Cartão CNPJ'}
              </button>
            </>
          ) : (
            <button type="button" className="ui-btn-primary empresa-config-card__btn" onClick={consultar} disabled={consultando}>
              {consultando ? 'Consultando…' : 'Consultar CNPJ'}
            </button>
          )}
        </div>
        <p className="empresa-receita-sync__nota">{fonteAtual?.nota}</p>

        {erro && <p className="empresa-receita-sync__erro">{erro}</p>}

        {receita && !diferencas.length && (
          <p className="empresa-receita-sync__ok">
            Nenhuma diferença: o cadastro já está igual ao que a fonte {fonteAtual?.label} informa.
            {fonte === 'brasilapi' ? ' Se a alteração é recente, tente o Cartão CNPJ em PDF.' : ''}
          </p>
        )}

        {diferencas.length > 0 && (
          <ul className="empresa-receita-sync__lista">
            {diferencas.map((d) => (
              <li key={d.id} className={`empresa-receita-sync__item${d.grupo === 'aviso' ? ' is-aviso' : ''}`}>
                {d.aplicar ? (
                  <input
                    type="checkbox"
                    checked={!!marcados[d.id]}
                    onChange={(e) => setMarcados((m) => ({ ...m, [d.id]: e.target.checked }))}
                    aria-label={`Aplicar ${d.label}`}
                  />
                ) : <span className="empresa-receita-sync__sem-check">!</span>}
                <div className="empresa-receita-sync__conteudo">
                  <strong>{d.label}</strong>
                  {d.grupo === 'campo' && (
                    <span className="empresa-receita-sync__de-para">
                      <span className="is-antes">{d.antes}</span>
                      <span aria-hidden="true">→</span>
                      <span className="is-depois">{d.depois}</span>
                    </span>
                  )}
                  {(d.entram || []).map((c) => (
                    <span key={`+${c.codigo}${c.descricao}`} className="empresa-receita-sync__mais">+ {c.codigo} — {c.descricao}</span>
                  ))}
                  {(d.saem || []).map((c) => (
                    <span key={`-${c.codigo}${c.descricao}`} className="empresa-receita-sync__menos">− {c.codigo} — {c.descricao}</span>
                  ))}
                  {d.grupo === 'aviso' && (
                    <span className="empresa-receita-sync__aviso-texto">
                      Não removo automaticamente: o sócio pode ter pró-labore e eSocial. Se saiu mesmo, remova no QSA.
                    </span>
                  )}
                  {d.id === 'cnaes_secundarios' && (
                    <span className="empresa-receita-sync__aviso-texto">Confira os anexos do Simples depois de aplicar.</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
