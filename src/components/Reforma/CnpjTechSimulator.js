'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import contabilService from '@/services/contabilService';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';

const VAZIO = Object.freeze({
  atividade_descricao: '', municipio: '', uf: '', mei_ocupacao_id: '', nbs_codigo: '', cnae: '',
  profissao_regulamentada: false, profissao_regulamentada_id: '', conselho_profissional: '',
  registro_profissional: '', ano_simulacao: 2027, receita_mensal: '', percentual_receita_pj: '',
  despesas_mensais: '', despesas_creditaveis_mensais: '', outras_rendas_mensais: '', dependentes: 0,
  contribui_inss: 'nao', inss_base_mensal: '', anexo_simples: 'III', percentual_folha: '',
  iss_percentual: '', presuncao_irpj_percentual: 32, presuncao_csll_percentual: 32, observacoes: '',
});

const PROFISSOES = {
  administrador: 'Administrador', advogado: 'Advogado', arquiteto_urbanista: 'Arquiteto e urbanista',
  assistente_social: 'Assistente social', bibliotecario: 'Bibliotecário', biologo: 'Biólogo', contador: 'Contador',
  economista: 'Economista', economista_domestico: 'Economista doméstico', profissional_educacao_fisica: 'Profissional de educação física',
  engenheiro_agronomo: 'Engenheiro ou agrônomo', estatistico: 'Estatístico', veterinario_zootecnista: 'Veterinário ou zootecnista',
  museologo: 'Museólogo', quimico: 'Químico', relacoes_publicas: 'Profissional de relações públicas',
  tecnico_industrial: 'Técnico industrial', tecnico_agricola: 'Técnico agrícola',
};

function Campo({ label, children, hint, wide = false }) {
  return <label className={`ctech-campo${wide ? ' ctech-campo--wide' : ''}`}><span>{label}</span>{children}{hint ? <small>{hint}</small> : null}</label>;
}
function dinheiro(valor) { return valor == null ? '—' : Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }

function ResultadoCard({ item, melhor }) {
  return <article className={`ctech-card${melhor ? ' ctech-card--melhor' : ''}${!item.elegivel ? ' ctech-card--inativo' : ''}`}>
    <div className="ctech-card__topo"><strong>{item.nome}</strong>{melhor ? <span>Menor custo</span> : null}</div>
    <b className="ctech-card__valor">{item.elegivel ? dinheiro(item.total_mensal) : 'Não elegível'}</b>
    <small>{item.elegivel ? 'estimativa mensal' : item.avisos?.[0]}</small>
    {item.elegivel ? <details><summary>Ver composição</summary><dl>
      {Object.entries(item.detalhes || {}).filter(([, v]) => v != null && typeof v !== 'object').map(([k, v]) =>
        <div key={k}><dt>{k.replaceAll('_', ' ')}</dt><dd>{typeof v === 'number' ? v.toLocaleString('pt-BR') : String(v)}</dd></div>)}
    </dl>{(item.avisos || []).map((aviso) => <p key={aviso}>{aviso}</p>)}</details> : null}
  </article>;
}

export default function CnpjTechSimulator({ empresaId, cliente }) {
  const [dados, setDados] = useState(VAZIO);
  const [catalogos, setCatalogos] = useState(null);
  const [simulacao, setSimulacao] = useState(null);
  const [loading, setLoading] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState('');
  const [erro, setErro] = useState('');
  const carregar = useCallback(async () => {
    if (!empresaId) return;
    setLoading(true); setErro('');
    try {
      const [config, listas] = await Promise.all([contabilService.getCnpjTechConfig(empresaId), contabilService.getCnpjTecnicoCatalogos(empresaId)]);
      setDados({ ...VAZIO, ...(config?.dados || {}) }); setCatalogos(listas);
    } catch (e) { setErro(e?.message || 'Não foi possível carregar os dados.'); } finally { setLoading(false); }
  }, [empresaId]);
  useEffect(() => { carregar(); }, [carregar]);
  const patch = (campo, valor) => setDados((atual) => ({ ...atual, [campo]: valor }));
  const ocupacao = useMemo(() => catalogos?.ocupacoes_mei?.find((x) => x.id === dados.mei_ocupacao_id), [catalogos, dados.mei_ocupacao_id]);
  const nbs = useMemo(() => catalogos?.nbs?.find((x) => x.codigo === dados.nbs_codigo), [catalogos, dados.nbs_codigo]);
  const cnae = useMemo(() => catalogos?.cnaes?.find((x) => x.cnae === dados.cnae), [catalogos, dados.cnae]);
  function escolherOcupacao(id) {
    const item = catalogos?.ocupacoes_mei?.find((x) => x.id === id);
    setDados((atual) => ({ ...atual, mei_ocupacao_id: id, atividade_descricao: item?.ocupacao || atual.atividade_descricao, cnae: item?.cnae || atual.cnae }));
  }
  async function salvarESimular(e) {
    e.preventDefault(); setSalvando(true); setMensagem(''); setErro('');
    try {
      const r = await contabilService.simularCnpjTecnico(empresaId, dados);
      setDados({ ...VAZIO, ...(r?.dados || {}) }); setSimulacao(r?.simulacao || null);
      setMensagem('Dados salvos e cinco cenários recalculados.');
    } catch (err) { setErro(err?.message || 'Não foi possível calcular a simulação.'); } finally { setSalvando(false); }
  }
  if (loading) return <HubLoadingCentro text="Carregando Simulador CNPJ Técnico…" />;
  return <form className="ctech" onSubmit={salvarESimular}>
    <header className="ctech-head"><div><span className="ctech-kicker">Pessoa física</span><h2>Simulador CNPJ Técnico</h2>
      <p>Compare MEI, pessoa física com CNPJ, Simples e Lucro Presumido para {cliente?.razao_social || 'este cliente'}.</p></div><span className="ctech-doc">CPF cadastrado e protegido</span></header>

    <section className="ctech-secao"><Titulo numero="1" titulo="Atividade exercida" texto="A elegibilidade do MEI vem do Anexo XI; o tratamento do IBS/CBS vem do NBS." />
      <div className="ctech-grid ctech-grid--atividade">
        <Campo label="Ocupação permitida no MEI" wide hint={ocupacao ? `${ocupacao.cnae_formatado} · ISS ${ocupacao.iss ? 'sim' : 'não'} · ICMS ${ocupacao.icms ? 'sim' : 'não'}` : 'Selecione a descrição exata da ocupação oficial.'}><select className="ui-input" value={dados.mei_ocupacao_id} onChange={(e) => escolherOcupacao(e.target.value)}><option value="">Não encontrei / atividade não permitida</option>{(catalogos?.ocupacoes_mei || []).map((x) => <option key={x.id} value={x.id}>{x.ocupacao} — {x.cnae_formatado}</option>)}</select></Campo>
        <Campo label="NBS da operação" wide hint={nbs?.itens_lc116?.length ? `LC 116: ${nbs.itens_lc116.map((x) => x.codigo).join(', ')}` : 'Use o serviço efetivamente prestado.'}><select className="ui-input" value={dados.nbs_codigo} onChange={(e) => patch('nbs_codigo', e.target.value)}><option value="">Selecione o NBS</option>{(catalogos?.nbs || []).map((x) => <option key={x.codigo} value={x.codigo}>{x.codigo} — {x.descricao}</option>)}</select></Campo>
        <Campo label="CNAE de referência" wide hint={cnae?.possui_ocupacao_mei ? 'Possui ocupação MEI; a descrição exata é que confirma a permissão.' : null}><select className="ui-input" value={dados.cnae} onChange={(e) => patch('cnae', e.target.value)}><option value="">Selecione o CNAE</option>{(catalogos?.cnaes || []).map((x) => <option key={x.cnae} value={x.cnae}>{x.cnae_formatado} — {x.descricao}</option>)}</select></Campo>
        <Campo label="Município"><input className="ui-input" value={dados.municipio} onChange={(e) => patch('municipio', e.target.value)} placeholder="Cidade onde atua" /></Campo>
        <Campo label="UF"><input className="ui-input" value={dados.uf} maxLength={2} onChange={(e) => patch('uf', e.target.value.toUpperCase())} placeholder="SP" /></Campo>
        <Campo label="Ano"><select className="ui-input" value={dados.ano_simulacao} onChange={(e) => patch('ano_simulacao', Number(e.target.value))}>{[2027, 2028, 2029, 2030, 2031, 2032, 2033].map((ano) => <option key={ano}>{ano}</option>)}</select></Campo>
      </div>
      <label className="ctech-check"><input type="checkbox" checked={dados.profissao_regulamentada} onChange={(e) => patch('profissao_regulamentada', e.target.checked)} /><span>Profissão regulamentada por conselho</span></label>
      {dados.profissao_regulamentada ? <div className="ctech-grid ctech-grid--3"><Campo label="Profissão (art. 127)"><select className="ui-input" value={dados.profissao_regulamentada_id} onChange={(e) => patch('profissao_regulamentada_id', e.target.value)}><option value="">Outra profissão</option>{Object.entries(PROFISSOES).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}</select></Campo><Campo label="Conselho"><input className="ui-input" value={dados.conselho_profissional} onChange={(e) => patch('conselho_profissional', e.target.value)} placeholder="CRC, CREA, CRECI…" /></Campo><Campo label="Registro"><input className="ui-input" value={dados.registro_profissional} onChange={(e) => patch('registro_profissional', e.target.value)} /></Campo></div> : null}
    </section>

    <section className="ctech-secao"><Titulo numero="2" titulo="Receita, despesas e INSS" texto="Valores mensais usados nos cinco cenários." /><div className="ctech-grid ctech-grid--4">
      <Numero label="Receita mensal" valor={dados.receita_mensal} set={(v) => patch('receita_mensal', v)} />
      <Numero label="Receita de clientes PJ (%)" valor={dados.percentual_receita_pj} set={(v) => patch('percentual_receita_pj', v)} max="100" />
      <Numero label="Despesas dedutíveis da PF" valor={dados.despesas_mensais} set={(v) => patch('despesas_mensais', v)} />
      <Numero label="Despesas com crédito IBS/CBS" valor={dados.despesas_creditaveis_mensais} set={(v) => patch('despesas_creditaveis_mensais', v)} />
      <Numero label="Outras rendas tributáveis" valor={dados.outras_rendas_mensais} set={(v) => patch('outras_rendas_mensais', v)} />
      <Numero label="Dependentes" valor={dados.dependentes} set={(v) => patch('dependentes', v)} step="1" />
      <Campo label="Contribuição ao INSS"><select className="ui-input" value={dados.contribui_inss} onChange={(e) => patch('contribui_inss', e.target.value)}><option value="nao">Não recolhe nesta atividade</option><option value="simplificado">Plano simplificado — 11%</option><option value="normal">Plano normal — 20%</option><option value="empresa">Retenção por empresa</option><option value="outro_vinculo">Outro vínculo</option><option value="teto">Já atingiu o teto</option></select></Campo>
      <Numero label="Base mensal do INSS" valor={dados.inss_base_mensal} set={(v) => patch('inss_base_mensal', v)} />
    </div></section>

    <section className="ctech-secao"><Titulo numero="3" titulo="Premissas empresariais" texto="Confirme o anexo, o ISS municipal e as presunções." /><div className="ctech-grid ctech-grid--4">
      <Campo label="Anexo do Simples"><select className="ui-input" value={dados.anexo_simples} onChange={(e) => patch('anexo_simples', e.target.value)}>{['I', 'II', 'III', 'IV', 'V'].map((x) => <option key={x}>{x}</option>)}</select></Campo>
      <Numero label="Folha / receita (%)" valor={dados.percentual_folha} set={(v) => patch('percentual_folha', v)} max="100" />
      <Numero label="ISS municipal (%)" valor={dados.iss_percentual} set={(v) => patch('iss_percentual', v)} max="5" />
      <Numero label="Presunção IRPJ (%)" valor={dados.presuncao_irpj_percentual} set={(v) => patch('presuncao_irpj_percentual', v)} max="100" />
      <Numero label="Presunção CSLL (%)" valor={dados.presuncao_csll_percentual} set={(v) => patch('presuncao_csll_percentual', v)} max="100" />
    </div></section>

    {simulacao ? <section className="ctech-resultado"><div className="ctech-resultado__head"><div><span className="ctech-kicker">Comparação</span><h3>Estimativa para {simulacao.ano}</h3></div><span>{dinheiro(simulacao.receita_mensal)} de receita/mês</span></div><div className="ctech-cenarios">{simulacao.cenarios.map((item) => <ResultadoCard key={item.id} item={item} melhor={item.id === simulacao.melhor_cenario_id} />)}</div><p className="ctech-aviso">{simulacao.aviso}</p></section> : null}
    <section className="ctech-secao"><Campo label="Observações"><textarea className="ui-input ctech-textarea" value={dados.observacoes} onChange={(e) => patch('observacoes', e.target.value)} placeholder="Informações que podem mudar o enquadramento" /></Campo></section>
    <footer className="ctech-acoes"><span className={erro ? 'ctech-msg ctech-msg--erro' : 'ctech-msg'}>{erro || mensagem || `${catalogos?.meta?.mei?.ocupacoes_unicas || 0} ocupações MEI · ${catalogos?.meta?.nbs?.nbs_unicos || 0} NBS · ${catalogos?.meta?.cnae?.cnaes || 0} CNAEs`}</span><button type="submit" className="ui-btn-primary" disabled={salvando}>{salvando ? 'Calculando…' : 'Salvar e simular'}</button></footer>
  </form>;
}

function Titulo({ numero, titulo, texto }) { return <div className="ctech-secao__titulo"><span>{numero}</span><div><h3>{titulo}</h3><p>{texto}</p></div></div>; }
function Numero({ label, valor, set, max, step = '0.01' }) { return <Campo label={label}><input className="ui-input" type="number" min="0" max={max} step={step} value={valor ?? ''} onChange={(e) => set(e.target.value)} /></Campo>; }
