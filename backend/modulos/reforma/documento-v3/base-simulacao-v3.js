'use strict';
const parametros=require('../../../data/reforma_tributaria/parametros_motor.json');
const {resolverIbsCronograma}=require('../reforma-simulacao.service');
const reparticao=require('../../../data/regimes/simples_nacional_reparticao.json');
const ORDEM=['I','II','III','IV','V'];
const round2=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
function montarBaseSimulacao({situacaoAtual,composicaoDas}={}){
  const anexos=[...new Set((composicaoDas?.items||[]).map(x=>x.anexo))].sort((a,b)=>ORDEM.indexOf(a)-ORDEM.indexOf(b));
  const partilhas=anexos.flatMap(anexo=>(reparticao.anexos[anexo]||[]).map(linha=>Object.freeze({anexo,...linha,atual:(composicaoDas.items||[]).some(item=>item.anexo===anexo&&item.faixa===linha.faixa)})));
  const ref=parametros.aliquota_referencia||{};
  const progressao=Object.entries(parametros.cronograma||{}).map(([ano,c])=>{
    let cbs=0,ibs=0;
    if(c.simples_pode_optar_efeito){cbs=Math.max(0,round2((Number(c.cbs_fator)||0)*((Number(ref.cbs)||0)+(Number(c.cbs_pp_ajuste)||0))));ibs=round2(resolverIbsCronograma(c,ref.ibs).aliquotaCheia);}
    return Object.freeze({ano:Number(ano),cbs,ibs,total:round2(cbs+ibs),fase:c.fase||'—',observacao:c.obs||'',pleno:Number(ano)===2033});
  });
  return Object.freeze({calculavel:!!situacaoAtual?.calculavel,motivo:situacaoAtual?.motivo||null,anexos:Object.freeze(anexos),partilhas:Object.freeze(partilhas),progressao:Object.freeze(progressao),estimativa:true,aviso:parametros.aviso||''});
}
module.exports={montarBaseSimulacao};
