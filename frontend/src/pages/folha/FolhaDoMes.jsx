import { useCallback, useEffect, useState } from 'react';
import { abrirPdf, api, baixarArquivo } from '../../api';
import { useAvisar, useConfirmar } from '../../components/feedback';
import { Campo, Carregando, ErroTela, ModalPagamento, SeletorMes, SituacaoFolha, useTrabalhadores } from '../../components/ui';
import { MODO_APP } from '../../plataforma';
import { brl, diasDoMes, mesLongo, ROTULOS } from '../../utils';
import DetalheFolha from './DetalheFolha';

/** Calculada, fechada, paga: até onde a folha de cada pessoa já andou. */
function Trilha({ folha }) {
  const feito = [Boolean(folha), folha?.status === 'fechada', Boolean(folha?.pago_em)];
  return <span className="trilha" aria-hidden="true">{feito.map((f, i) => <i key={i} className={f ? 'feito' : ''} />)}</span>;
}

/** Calcular, conferir, fechar e pagar a folha de uma competência. */
export default function FolhaDoMes({ mes, onMes }) {
  const avisar = useAvisar();
  const confirmar = useConfirmar();
  const trabalhadores = useTrabalhadores();
  const [folhas, setFolhas] = useState(null);
  const [dias, setDias] = useState({});
  const [uteis, setUteis] = useState({});
  const [sugestao, setSugestao] = useState({});
  const [detalhe, setDetalhe] = useState(null);
  const [pagando, setPagando] = useState(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [recemFechada, setRecemFechada] = useState(null);

  const carregar = useCallback(async () => {
    setErro('');
    try {
      const [lista, sugeridos] = await Promise.all([
        api.get(`/folha?mes_ano=${mes}&resumida=true`),
        api.get(`/folha/dias-uteis?mes_ano=${mes}`),
      ]);
      setFolhas(lista);
      setDias(Object.fromEntries(lista.map((f) => [f.trabalhador_id, f.dias_trabalhados])));
      setSugestao(Object.fromEntries(sugeridos.map((s) => [s.trabalhador_id, s])));
      // Folha já calculada mantém os dias úteis usados; senão, sugere pelo calendário do trabalhador
      const salvos = Object.fromEntries(lista.filter((f) => f.dias_uteis != null).map((f) => [f.trabalhador_id, f.dias_uteis]));
      setUteis({ ...Object.fromEntries(sugeridos.map((s) => [s.trabalhador_id, s.dias_uteis])), ...salvos });
    } catch (e) { setErro(e.message); }
  }, [mes]);
  useEffect(() => { setFolhas(null); carregar(); }, [carregar]);

  const seletor = (
    <div className="barra-tela">
      <SeletorMes mes={mes} onChange={onMes} />
    </div>
  );
  if (erro) return <>{seletor}<ErroTela mensagem={erro} onTentar={carregar} /></>;
  if (!folhas || !trabalhadores) return <>{seletor}<Carregando linhas={4} /></>;

  const porTrabalhador = Object.fromEntries(folhas.map((f) => [f.trabalhador_id, f]));
  // Inclui trabalhadores inativos que já tenham folha no mês
  const linhas = [
    ...trabalhadores,
    ...folhas.filter((f) => !trabalhadores.some((t) => t.id === f.trabalhador_id))
      .map((f) => ({ id: f.trabalhador_id, nome: f.trabalhador_nome, tipo_contrato: f.tipo_contrato })),
  ];
  const diasNoMes = diasDoMes(mes);
  // Sem folha calculada: mês completo, ou a partir da admissão no mês dela
  const diasPadrao = (t) => sugestao[t.id]?.dias_sugeridos ?? diasNoMes;
  const abertas = linhas.filter((t) => porTrabalhador[t.id]?.status !== 'fechada');

  const semFolha = linhas.filter((t) => !porTrabalhador[t.id]).length;

  const executar = async (acao, sucesso) => {
    setOcupado(true);
    try {
      await acao();
      if (sucesso) avisar({ sucesso });
      await carregar();
    } catch (e) { avisar({ erro: e.message }); } finally { setOcupado(false); }
  };

  const corpo = (t) => ({
    trabalhador_id: t.id,
    mes_ano: mes,
    dias_trabalhados: Number(dias[t.id] ?? diasPadrao(t)),
    // Vazio = o servidor calcula pelo calendário do trabalhador
    dias_uteis: uteis[t.id] === '' || uteis[t.id] == null ? undefined : Number(uteis[t.id]),
  });

  const calcular = (t) => executar(() => api.post('/folha/calcular', corpo(t)), `Folha de ${t.nome} calculada.`);

  const calcularTodas = () => executar(async () => {
    for (const t of abertas) await api.post('/folha/calcular', corpo(t));
  }, abertas.length === 1 ? 'Folha calculada.' : `${abertas.length} folhas calculadas.`);

  const fechar = async (f) => {
    if (!await confirmar({
      titulo: `Fechar a folha de ${f.trabalhador_nome}?`,
      texto: `Os lançamentos de ${mesLongo(mes).toLowerCase()} ficam bloqueados e o recibo passa a valer.`,
      acao: 'Fechar folha',
    })) return;
    executar(async () => {
      await api.post(`/folha/${f.id}/fechar`);
      setRecemFechada(f.id);
    }, `Folha de ${f.trabalhador_nome} fechada. O recibo já pode ser impresso.`);
  };
  const pagar = (f, data) => executar(async () => {
    await api.post(`/folha/${f.id}/pagar`, { pago_em: data });
    setPagando(null);
  }, `Pagamento de ${f.trabalhador_nome} registrado.`);
  const pdf = (f) => abrirPdf(`/folha/${f.id}/recibo.pdf`).catch((e) => avisar({ erro: e.message }));

  const total = (campo) => folhas.reduce((s, f) => s + Number(f[campo]), 0);
  const comRegistro = folhas.some((f) => f.tipo_contrato === 'com_registro');
  const guiaPdf = () => abrirPdf(`/folha/esocial.pdf?mes_ano=${mes}`).catch((e) => avisar({ erro: e.message }));
  const guiaCsv = () => baixarArquivo(`/folha/esocial.csv?mes_ano=${mes}`, `esocial_${mes}.csv`).catch((e) => avisar({ erro: e.message }));

  return (
    <>
      <div className="barra-tela">
        <SeletorMes mes={mes} onChange={onMes} />
        {abertas.length > 0 && (
          <button className="btn" onClick={calcularTodas} disabled={ocupado}>
            {ocupado ? 'Calculando…' : semFolha ? 'Calcular todas' : 'Recalcular todas'}
          </button>
        )}
      </div>

      <div className="folha-grade">
        <section className="quadro escuro resumo-folha" aria-label={`Resumo de ${mesLongo(mes).toLowerCase()}`}>
          <h2 className="titulo-simples">Líquido do mês</h2>
          <p className="valor-grande">{brl(total('salario_liquido'))}</p>
          <p className="nota-quadro">
            {semFolha ? `Parcial: ${semFolha === 1 ? 'falta calcular 1 folha' : `faltam calcular ${semFolha} folhas`}.` : 'Todas as folhas calculadas.'}
          </p>
          <dl>
            <div><dt>Encargos e reserva</dt><dd>{brl(total('encargos_recolher_guardar'))}</dd></div>
            <div><dt>Fechadas</dt><dd>{linhas.length - abertas.length} de {linhas.length}</dd></div>
            <div><dt>Pagas</dt><dd>{folhas.filter((f) => f.pago_em).length} de {linhas.length}</dd></div>
          </dl>
        </section>

        <ul className="folhas">
          {linhas.length === 0 && <li className="vazio">Nenhum trabalhador ativo.</li>}
          {linhas.map((t) => {
            const f = porTrabalhador[t.id];
            const fechada = f?.status === 'fechada';
            // Dias alterados depois do cálculo: o valor na tela está velho, então o passo volta a ser calcular
            const mudou = f && !fechada && (Number(dias[t.id]) !== f.dias_trabalhados
              || (sugestao[t.id]?.tem_vt_diario && f.dias_uteis != null && Number(uteis[t.id]) !== f.dias_uteis));
            const recibo = `${MODO_APP ? 'Enviar ' : 'Ver '}${t.tipo_contrato === 'com_registro' ? 'holerite' : 'recibo'}`;
            return (
              <li key={t.id} className={`folha-pessoa ${f?.pago_em ? 'encerrada' : ''}`}>
                <header>
                  <div><h3>{t.nome}</h3><small>{ROTULOS.tipo_contrato[t.tipo_contrato]}</small></div>
                  <div className="folha-situacao"><SituacaoFolha folha={f} recemFechada={f?.id === recemFechada} /><Trilha folha={f} /></div>
                </header>
                <div className="folha-meio">
                  <div className="folha-valor">
                    <strong>{f ? brl(f.salario_liquido) : '—'}</strong>
                    <small>{!f ? 'líquido a calcular' : mudou ? 'valor antigo: recalcule' : `líquido, mais ${brl(f.encargos_recolher_guardar)} de ${t.tipo_contrato === 'com_registro' ? 'encargos' : 'reserva'}`}</small>
                  </div>
                  {fechada ? (
                    <p className="folha-dias-texto">
                      {f.dias_trabalhados} de {diasNoMes} dias{f.dias_uteis != null && <><br />{f.dias_uteis} dias de vale-transporte</>}
                    </p>
                  ) : (
                    <div className="folha-dias">
                      <Campo label={`Dias (de ${diasNoMes})`}>
                        <input type="number" min="0" max={diasNoMes} aria-label={`Dias trabalhados de ${t.nome}`}
                          value={dias[t.id] ?? diasPadrao(t)} onChange={(e) => setDias({ ...dias, [t.id]: e.target.value })} />
                      </Campo>
                      {sugestao[t.id]?.tem_vt_diario && (
                        <Campo label="Dias de VT">
                          <input type="number" min="0" max="31" aria-label={`Dias úteis do vale-transporte de ${t.nome}`}
                            title={`Sugerido: ${sugestao[t.id].dias_uteis}`}
                            value={uteis[t.id] ?? ''} onChange={(e) => setUteis({ ...uteis, [t.id]: e.target.value })} />
                        </Campo>
                      )}
                    </div>
                  )}
                </div>
                <footer>
                  {/* Um só botão cheio por pessoa, o próximo passo: calcular → fechar → pagar */}
                  {(!f || mudou) && <button className="btn primario" disabled={ocupado} onClick={() => calcular(t)}>{f ? 'Recalcular' : 'Calcular'}</button>}
                  {f && !fechada && !mudou && <button className="btn primario" disabled={ocupado} onClick={() => fechar(f)}>Fechar folha</button>}
                  {fechada && !f.pago_em && <button className="btn primario" disabled={ocupado} onClick={() => setPagando(f)}>Marcar como paga</button>}
                  {fechada && <button className="btn" onClick={() => pdf(f)}>{recibo}</button>}
                  {f && !fechada && !mudou && <button className="btn-link" disabled={ocupado} onClick={() => calcular(t)}>Recalcular</button>}
                  {f && <button className="btn-link" onClick={() => setDetalhe(f.id)}>Detalhes</button>}
                </footer>
              </li>
            );
          })}
        </ul>

        <div className="folha-ajuda">
          {comRegistro && (
            <section className="ajuda-bloco">
              <h3>Lançar no eSocial</h3>
              <p>O portal não aceita importar arquivos. A guia mostra o que digitar em Folha/Recolhimento.</p>
              <div className="acoes">
                <button className="btn" onClick={guiaPdf}>Guia (PDF)</button>
                <button className="btn" onClick={guiaCsv}>Planilha (CSV)</button>
              </div>
              <p className="dica">Salário e INSS o eSocial calcula sozinho; use-os para conferir.</p>
            </section>
          )}
          <details className="explicacao">
            <summary>Como os dias entram no cálculo</summary>
            <p>
              Mês completo ({diasNoMes} dias) paga o salário cheio, como no mês comercial de 30 dias. Use menos dias só em
              admissão, desligamento ou afastamento: o salário fica proporcional aos {diasNoMes} dias do mês. Faltas e horas
              extras vão em Lançamentos. O vale-transporte segue os dias úteis do calendário de cada trabalhador; ajuste se
              houver feriado local ou folga.
            </p>
          </details>
        </div>
      </div>

      {detalhe && <DetalheFolha folhaId={detalhe} onClose={() => setDetalhe(null)} onAlterado={carregar} />}
      {pagando && (
        <ModalPagamento
          descricao={`Folha de ${pagando.trabalhador_nome}`}
          valor={pagando.salario_liquido}
          onClose={() => setPagando(null)}
          onConfirmar={(data) => pagar(pagando, data)}
        />
      )}
    </>
  );
}
