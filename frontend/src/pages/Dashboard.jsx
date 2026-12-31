import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { MODO_APP } from '../plataforma';
import { Carregando, ErroTela, SituacaoFolha } from '../components/ui';
import { brl, mesAtual, mesLongo, ROTULOS } from '../utils';

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/** Férias com o prazo legal expirado (pagamento em dobro): mais grave que as que ainda estão por vencer. */
const vencidas = (alerta) => alerta.texto.startsWith('Férias vencidas');

/** A frase que responde "o que falta?" antes de qualquer número. */
function oQueFalta({ semFolha, rascunhos, aPagar }) {
  if (semFolha.length) return `Falta calcular ${plural(semFolha.length, 'folha', 'folhas')}.`;
  if (rascunhos.length) return `Falta revisar e fechar ${plural(rascunhos.length, 'folha', 'folhas')}.`;
  if (aPagar.length) return `Falta registrar ${plural(aPagar.length, 'pagamento', 'pagamentos')}.`;
  return 'Tudo certo: folhas fechadas e pagas.';
}

/** O mês em ordem: lançar, calcular, fechar, pagar. A etapa atual já vem aberta com quem depende dela. */
function CaminhoDoMes({ etapas, atual }) {
  const [aberta, setAberta] = useState(atual);
  useEffect(() => { setAberta(atual); }, [atual]);
  return (
    <ol className="caminho">
      {etapas.map((e, i) => {
        const expandida = aberta === e.id;
        return (
          <li key={e.id} className={`${expandida ? 'aberta' : ''} ${e.pronta ? 'pronta' : ''}`}>
            <h3>
              <button type="button" aria-expanded={expandida} aria-controls={`etapa-${e.id}`} onClick={() => setAberta(expandida ? null : e.id)}>
                <span className="numero">{i + 1}</span>
                <span className="nome-etapa">{e.titulo}</span>
                <span className="andamento">{e.andamento}</span>
                <span className="sinal" aria-hidden="true" />
              </button>
            </h3>
            {expandida && (
              <div className="etapa-corpo" id={`etapa-${e.id}`}>
                {e.pessoas.length > 0
                  ? <ul>{e.pessoas.map((p) => <li key={p.id}><strong>{p.nome}</strong><span>{p.nota}</span></li>)}</ul>
                  : <p>{e.vazio}</p>}
                <Link className="btn primario" to={e.to}>{e.acao}</Link>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Um total grande e, ao abrir cada pessoa, de onde ele vem. */
function Quadro({ titulo, valor, nota, classe = '', controle, children }) {
  return (
    <section className={`quadro ${classe}`}>
      <header><h3>{titulo}</h3>{controle}</header>
      <p className="valor-grande">{valor}</p>
      <p className="nota-quadro">{nota}</p>
      {children}
    </section>
  );
}

function Pessoa({ nome, total, maior, linhas, rodape }) {
  return (
    <details className="pessoa">
      <summary>
        <span className="linha-pessoa"><span>{nome}</span><strong>{brl(total)}</strong></span>
        <span className="medida" aria-hidden="true"><span style={{ width: `${maior ? Math.max(2, (total / maior) * 100) : 0}%` }} /></span>
      </summary>
      <dl className="linhas-resumo">
        {linhas.map(([rotulo, v, detalhe]) => (
          <div key={rotulo}><dt>{rotulo}</dt><dd>{brl(v)}</dd>{detalhe && <dd className="detalhe">{detalhe}</dd>}</div>
        ))}
      </dl>
      {rodape && <small>{rodape}</small>}
    </details>
  );
}

function Dinheiro({ resumo, ano, onAno }) {
  const anoAtual = new Date().getFullYear();
  const anos = Array.from({ length: 5 }, (_, i) => anoAtual - i);
  const comReserva = resumo.trabalhadores.filter((t) => t.provisoes);
  const maiorReserva = Math.max(0, ...comReserva.map((t) => Number(t.provisoes.saldo_total)));
  const maiorCusto = Math.max(0, ...resumo.trabalhadores.map((t) => Number(t.total)));
  const detalhe = (p) => `${brl(p.provisionado)} provisionado, ${brl(p.pago)} pago`;
  return (
    <div className="quadros">
      {comReserva.length > 0 && (
        <Quadro titulo="Para guardar" classe="verde-limao" valor={brl(resumo.totais.reservas)} nota="Reserva de hoje para férias, 13º e encargos.">
          {comReserva.map((t) => {
            const p = t.provisoes;
            return (
              <Pessoa key={t.trabalhador_id} nome={t.trabalhador_nome} total={Number(p.saldo_total)} maior={maiorReserva}
                linhas={[
                  ['Férias + 1/3', p.ferias.saldo, detalhe(p.ferias)],
                  ...p.decimo_terceiro.map((d) => [`13º de ${d.ano}`, d.saldo, detalhe(d)]),
                  ...(p.encargos ? [['Encargos sobre férias e 13º', p.encargos.saldo, detalhe(p.encargos)]] : []),
                ]}
                rodape={p.meses_estimados > 0 && `${plural(p.meses_estimados, 'mês sem folha calculada entrou', 'meses sem folha calculada entraram')} pelo salário do cadastro.`} />
            );
          })}
        </Quadro>
      )}
      <Quadro titulo="Custo do ano" valor={brl(resumo.totais.total)}
        nota={resumo.totais.em_aberto > 0 ? `${brl(resumo.totais.em_aberto)} ainda em aberto.` : 'Nada em aberto.'}
        controle={(
          <select className="ano" aria-label="Ano" value={ano} onChange={(e) => onAno(Number(e.target.value))}>
            {anos.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        )}>
        {resumo.trabalhadores.map((t) => (
          <Pessoa key={t.trabalhador_id} nome={`${t.trabalhador_nome}${t.ativo ? '' : ' (inativo)'}`} total={Number(t.total)} maior={maiorCusto}
            linhas={Object.entries(resumo.categorias).filter(([c]) => Number(t.valores[c])).map(([c, rotulo]) => [rotulo, t.valores[c]])}
            rodape={t.pendentes > 0 && `${plural(t.pendentes, 'pagamento', 'pagamentos')} em aberto: ${brl(t.em_aberto)} líquidos.`} />
        ))}
        <p className="dica">Folhas entram pela competência; férias e 13º, pela data de pagamento. Encargos estimados da guia DAE, sem o INSS descontado do empregado.</p>
      </Quadro>
    </div>
  );
}

/** Primeiro uso: o caminho até a primeira folha. Some quando tudo está cadastrado. */
function PrimeirosPassos({ contratante, trabalhadores }) {
  if (MODO_APP || (contratante && trabalhadores.length)) return null;
  return (
    <section className="painel">
      <h3>Primeiros passos</h3>
      <ol className="passos">
        <li className={contratante ? 'feito' : ''}><Link to="/contratante">Informe o empregador e o local do serviço</Link>: saem nos recibos.</li>
        <li className={trabalhadores.length ? 'feito' : ''}><Link to="/trabalhadores">Cadastre quem trabalha na casa</Link>, com o objeto do contrato e o salário.</li>
        <li>Lance vales e horas extras do mês e calcule a folha.</li>
      </ol>
    </section>
  );
}

export default function Dashboard() {
  const mes = mesAtual();
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [ano, setAno] = useState(new Date().getFullYear());
  const [resumo, setResumo] = useState(null);

  useEffect(() => {
    api.get(`/resumo?ano=${ano}`).then(setResumo).catch((e) => setErro(e.message));
  }, [ano]);

  const carregar = useCallback(() => {
    setErro('');
    return Promise.all([
      api.get('/trabalhadores?apenas_ativos=true'),
      api.get(`/folha?mes_ano=${mes}&resumida=true`),
      api.get(`/eventos?mes_ano=${mes}`),
      api.get('/ferias/dashboard'),
      api.get('/contratante'),
    ])
      .then(([trabalhadores, folhas, eventos, ferias, contratante]) => setDados({ trabalhadores, folhas, eventos, ferias, contratante }))
      .catch((e) => setErro(e.message));
  }, [mes]);
  useEffect(() => { carregar(); }, [carregar]);

  if (erro) return <ErroTela mensagem={erro} onTentar={carregar} />;
  if (!dados) return <Carregando linhas={6} />;

  const { trabalhadores, folhas, eventos, ferias, contratante } = dados;
  const porTrabalhador = Object.fromEntries(folhas.map((f) => [f.trabalhador_id, f]));
  const alertas = ferias.flatMap((f) => f.alertas.map((a) => ({ nome: f.trabalhador_nome, texto: a })));
  const comFolha = trabalhadores.map((t) => ({ ...t, folha: porTrabalhador[t.id] }));
  const semFolha = comFolha.filter((t) => !t.folha);
  const rascunhos = comFolha.filter((t) => t.folha && t.folha.status !== 'fechada');
  const fechadas = comFolha.filter((t) => t.folha?.status === 'fechada');
  const aPagar = fechadas.filter((t) => !t.folha.pago_em);
  const total = trabalhadores.length;
  const valorAPagar = folhas.filter((f) => !f.pago_em).reduce((s, f) => s + Number(f.salario_liquido), 0);
  const nomeMes = mesLongo(mes).split(' ')[0];

  const resumoLancamentos = (id) => {
    const lista = eventos.filter((e) => e.trabalhador_id === id);
    if (!lista.length) return 'nada lançado';
    return [...new Set(lista.map((e) => ROTULOS.evento[e.tipo].split(' /')[0].toLowerCase()))].join(', ');
  };
  const etapas = [
    { id: 'lancar', titulo: 'Lançar', andamento: plural(eventos.length, 'lançamento', 'lançamentos'), to: '/lancamentos', acao: 'Lançar vale, falta ou hora extra',
      pessoas: trabalhadores.map((t) => ({ id: t.id, nome: t.nome, nota: resumoLancamentos(t.id) })) },
    { id: 'calcular', titulo: 'Calcular', andamento: `${total - semFolha.length} de ${total}`, pronta: !semFolha.length, to: '/folha',
      acao: semFolha.length ? `Calcular folha de ${nomeMes.toLowerCase()}` : 'Ver folha', vazio: 'Todas as folhas do mês já foram calculadas.',
      pessoas: semFolha.map((t) => ({ id: t.id, nome: t.nome, nota: 'ainda sem cálculo' })) },
    { id: 'fechar', titulo: 'Fechar', andamento: `${fechadas.length} de ${total}`, pronta: fechadas.length === total, to: '/folha',
      acao: rascunhos.length ? 'Revisar e fechar' : 'Ver folha', vazio: fechadas.length === total ? 'Todas as folhas do mês estão fechadas.' : 'Nenhum rascunho para revisar. Calcule as folhas que faltam.',
      pessoas: rascunhos.map((t) => ({ id: t.id, nome: t.nome, nota: `${brl(t.folha.salario_liquido)} em rascunho` })) },
    { id: 'pagar', titulo: 'Pagar', andamento: `${fechadas.length - aPagar.length} de ${total}`, pronta: fechadas.length === total && !aPagar.length, to: '/folha',
      acao: aPagar.length ? 'Registrar pagamento' : 'Ver folha', vazio: 'Nenhuma folha fechada aguardando pagamento.',
      pessoas: aPagar.map((t) => ({ id: t.id, nome: t.nome, nota: `${brl(t.folha.salario_liquido)} a pagar` })) },
  ];
  const atual = semFolha.length ? 'calcular' : rascunhos.length ? 'fechar' : aPagar.length ? 'pagar' : null;

  return (
    <>
      <div className="abertura">
        <div className="abertura-texto">
          <h1>{nomeMes} <span>{mes.slice(0, 4)}</span></h1>
          <p>{total ? oQueFalta({ semFolha, rascunhos, aPagar }) : `Cadastre quem trabalha na casa${MODO_APP ? ' (pelo navegador)' : ''} para começar a folha do mês.`}</p>
          {!total && !MODO_APP && <Link className="btn primario" to="/trabalhadores">Cadastrar trabalhador</Link>}
        </div>
        {total > 0 && (
          <section className="quadro escuro" aria-label="A pagar no mês">
            <h2 className="titulo-simples">A pagar no mês</h2>
            <p className="valor-grande">{brl(valorAPagar)}</p>
            {semFolha.length > 0 && <p className="nota-quadro">Parcial: {plural(semFolha.length, 'folha ainda não entrou', 'folhas ainda não entraram')} na soma.</p>}
            <ul className="pagaveis">
              {comFolha.map((t) => (
                <li key={t.id}>
                  {MODO_APP ? <span>{t.nome}</span> : <Link to={`/trabalhadores/${t.id}`}>{t.nome}</Link>}
                  <strong>{t.folha ? brl(t.folha.salario_liquido) : '—'}</strong>
                  <SituacaoFolha folha={t.folha} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <PrimeirosPassos contratante={contratante} trabalhadores={trabalhadores} />

      {alertas.length > 0 && (
        <section className={`faixa-alerta ${alertas.some(vencidas) ? 'vencida' : ''}`}>
          <div>
            <h2 className="titulo-simples">{alertas.some(vencidas) ? 'Férias vencidas' : 'Férias a conceder'}</h2>
            <ul>{alertas.map((a) => <li key={a.nome + a.texto}><strong>{a.nome}</strong>: {a.texto}</li>)}</ul>
          </div>
          <Link className="btn" to="/ferias">Resolver férias</Link>
        </section>
      )}

      {total > 0 && (
        <section className="secao">
          <h2>O mês, passo a passo</h2>
          <CaminhoDoMes etapas={etapas} atual={atual} />
        </section>
      )}

      {resumo && resumo.trabalhadores.length > 0 && (
        <section className="secao">
          <h2>Reservas e custos</h2>
          <Dinheiro resumo={resumo} ano={ano} onAno={setAno} />
        </section>
      )}
    </>
  );
}
