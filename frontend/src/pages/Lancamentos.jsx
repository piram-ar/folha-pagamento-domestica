import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useAvisar, useConfirmar } from '../components/feedback';
import { Campo, Carregando, InputValor, SeletorMes, useTrabalhadores } from '../components/ui';
import { brl, dataBR, diasDoMes, hoje, mesAtual, mesLongo, numero, ROTULOS } from '../utils';

// Cada tipo já diz o que faz com o salário
const TIPOS = [
  { tipo: 'vale_antecipacao', label: 'Vale', soma: false },
  { tipo: 'falta', label: 'Falta', soma: false },
  { tipo: 'hora_extra', label: 'Hora extra', soma: true },
  { tipo: 'bonus', label: 'Bônus', soma: true },
];
const SOMA = Object.fromEntries(TIPOS.map((t) => [t.tipo, t.soma]));
const comSinal = (v) => (v ? `${v < 0 ? '−' : '+'} ${brl(Math.abs(v))}` : brl(0));

/** Opções lado a lado no lugar de uma lista suspensa: tudo à vista, um toque só. */
function Escolha({ titulo, nome, opcoes, valor, onChange, classe = '' }) {
  return (
    <fieldset className={`escolha ${classe}`}>
      <legend>{titulo}</legend>
      <div>
        {opcoes.map((o) => (
          <label key={o.valor}>
            <input type="radio" name={nome} value={o.valor} checked={valor === o.valor} onChange={() => onChange(o.valor)} />
            <span>{o.rotulo}{o.nota && <small>{o.nota}</small>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const FORM_VAZIO = { valor: '', horas: '', percentual: '50', faltaPor: 'dias', dias: '1', descricao: '', data: hoje() };

export default function Lancamentos() {
  const lista = useTrabalhadores();
  const trabalhadores = useMemo(() => lista || [], [lista]);
  const [mes, setMes] = useState(mesAtual());
  const [trabalhadorId, setTrabalhadorId] = useState('');
  const [tipo, setTipo] = useState('vale_antecipacao');
  const [form, setForm] = useState(FORM_VAZIO);
  const [eventos, setEventos] = useState(null);
  const [fechadas, setFechadas] = useState([]);
  const [enviando, setEnviando] = useState(false);
  const avisar = useAvisar();
  const confirmar = useConfirmar();

  useEffect(() => {
    if (!trabalhadorId && trabalhadores.length) setTrabalhadorId(String(trabalhadores[0].id));
  }, [trabalhadores, trabalhadorId]);

  const carregar = useCallback(
    () => Promise.all([api.get(`/eventos?mes_ano=${mes}`), api.get(`/folha?mes_ano=${mes}&resumida=true`)])
      .then(([lancados, folhas]) => {
        setEventos(lancados);
        setFechadas(folhas.filter((f) => f.status === 'fechada').map((f) => String(f.trabalhador_id)));
      })
      .catch((e) => avisar({ erro: e.message })),
    [mes, avisar],
  );
  useEffect(() => { carregar(); }, [carregar]);

  const trabalhador = trabalhadores.find((t) => String(t.id) === trabalhadorId);
  const salario = Number(trabalhador?.salario_base || 0);
  const valorHora = salario / Number(trabalhador?.horas_mensais || 200);
  const set = (campo) => (e) => setForm({ ...form, [campo]: e.target.value });

  // Pré-visualização do valor calculado (o backend recalcula com precisão)
  const previa = useMemo(() => {
    const horas = Number(numero(form.horas)) || 0;
    if (tipo === 'hora_extra') return valorHora * (1 + Number(form.percentual) / 100) * horas;
    if (tipo === 'falta') return form.faltaPor === 'dias' ? (salario / diasDoMes(mes)) * (Number(form.dias) || 0) : valorHora * horas;
    return null;
  }, [tipo, form, salario, valorHora, mes]);

  const enviar = async (e) => {
    e.preventDefault();
    const base = {
      trabalhador_id: Number(trabalhadorId),
      mes_ano: mes,
      tipo,
      data_lancamento: form.data,
      descricao: form.descricao || null,
    };
    const num = numero;
    let dados;
    if (tipo === 'hora_extra') {
      dados = { ...base, quantidade_horas: num(form.horas), percentual_adicional: form.percentual };
    } else if (tipo === 'falta' && form.faltaPor === 'horas') {
      dados = { ...base, quantidade_horas: num(form.horas) };
    } else if (tipo === 'falta') {
      // O servidor calcula pelo salário do mês do lançamento (considera reajustes)
      dados = { ...base, quantidade_dias: Number(form.dias) };
    } else {
      dados = { ...base, valor: num(form.valor) };
    }
    setEnviando(true);
    try {
      const ev = await api.post('/eventos', dados);
      avisar({ sucesso: `${ROTULOS.evento[ev.tipo]} de ${brl(ev.valor)} lançado para ${trabalhador.nome}.` });
      setForm({ ...FORM_VAZIO, percentual: form.percentual, data: form.data });
      carregar();
    } catch (err) { avisar({ erro: err.message }); } finally { setEnviando(false); }
  };

  const excluir = async (ev) => {
    if (!await confirmar({ titulo: 'Excluir este lançamento?', texto: `${ROTULOS.evento[ev.tipo]} de ${brl(ev.valor)}, ${dataBR(ev.data_lancamento)}.`, acao: 'Excluir lançamento', perigo: true })) return;
    try {
      await api.del(`/eventos/${ev.id}`);
      carregar();
    } catch (err) { avisar({ erro: err.message }); }
  };

  if (!lista) return <Carregando linhas={5} />;

  const bloqueado = fechadas.includes(trabalhadorId);
  const nomes = Object.fromEntries(trabalhadores.map((t) => [t.id, t.nome]));
  const valorPrevisto = previa ?? (Number(numero(form.valor)) || 0);
  const soma = SOMA[tipo];
  // Quem tem lançamento no mês, inclusive inativos, com o efeito somado no salário
  const grupos = Object.values((eventos || []).reduce((acc, ev) => {
    const g = acc[ev.trabalhador_id] ||= { id: ev.trabalhador_id, nome: nomes[ev.trabalhador_id] || `Trabalhador inativo (nº ${ev.trabalhador_id})`, itens: [], efeito: 0 };
    g.itens.push(ev);
    g.efeito += (SOMA[ev.tipo] ? 1 : -1) * Number(ev.valor);
    return acc;
  }, {})).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  return (
    <>
      <div className="titulo-pagina">
        <h1 className="titulo-tela">Lançamentos</h1>
        <SeletorMes mes={mes} onChange={setMes} />
      </div>

      <div className="lancar-grade">
        <section className="quadro lancar">
          <h2 className="titulo-simples">Novo lançamento</h2>
          {trabalhadores.length === 0 ? <p className="vazio">Cadastre um trabalhador ativo para lançar vales, horas extras e faltas.</p> : (
            <form onSubmit={enviar}>
              <Escolha titulo="Para quem?" nome="trabalhador" valor={trabalhadorId} onChange={setTrabalhadorId}
                opcoes={trabalhadores.map((t) => ({ valor: String(t.id), rotulo: t.nome }))} />
              <Escolha titulo="O que aconteceu?" nome="tipo" classe="tipos" valor={tipo} onChange={setTipo}
                opcoes={TIPOS.map((t) => ({ valor: t.tipo, rotulo: t.label, nota: t.soma ? 'soma ao salário' : 'desconta do salário' }))} />

              {tipo === 'falta' && (
                <Escolha titulo="Descontar por" nome="falta-por" valor={form.faltaPor} onChange={(v) => setForm({ ...form, faltaPor: v })}
                  opcoes={[{ valor: 'dias', rotulo: 'Dias' }, { valor: 'horas', rotulo: 'Horas (atraso)' }]} />
              )}
              {tipo === 'hora_extra' && (
                <Escolha titulo="Quando foi?" nome="adicional" valor={form.percentual} onChange={(v) => setForm({ ...form, percentual: v })}
                  opcoes={[{ valor: '50', rotulo: 'Dia normal', nota: '50% a mais' }, { valor: '100', rotulo: 'Domingo ou feriado', nota: '100% a mais' }]} />
              )}

              <div className="lancar-campos">
                {(tipo === 'vale_antecipacao' || tipo === 'bonus') && (
                  <Campo label="Valor (R$)"><InputValor value={form.valor} onChange={set('valor')} placeholder="0,00" required /></Campo>
                )}
                {(tipo === 'hora_extra' || (tipo === 'falta' && form.faltaPor === 'horas')) && (
                  <Campo label="Horas"><InputValor value={form.horas} onChange={set('horas')} placeholder="0" required /></Campo>
                )}
                {tipo === 'falta' && form.faltaPor === 'dias' && (
                  <Campo label="Dias de falta"><input type="number" min="1" max="30" value={form.dias} onChange={set('dias')} required /></Campo>
                )}
                <Campo label="Data"><input type="date" value={form.data} onChange={set('data')} required /></Campo>
                <Campo label="Descrição (opcional)"><input value={form.descricao} onChange={set('descricao')} /></Campo>
              </div>
              {tipo === 'falta' && (
                <p className="dica">Registre faltas aqui e mantenha o mês completo ({diasDoMes(mes)} dias) na folha, para não descontar em dobro.</p>
              )}

              {bloqueado ? (
                <p className="alerta aviso">
                  A folha de {trabalhador?.nome} em {mesLongo(mes).toLowerCase()} está fechada. Reabra-a na tela da folha para lançar.
                </p>
              ) : (
                <div className="lancar-fim">
                  <p>
                    <strong className="valor-grande">{comSinal(soma ? valorPrevisto : -valorPrevisto)}</strong>
                    <span>no salário de {mesLongo(mes).split(' ')[0].toLowerCase()}{previa !== null && ` (hora: ${brl(valorHora)})`}</span>
                  </p>
                  <button className="btn primario" disabled={enviando}>
                    {enviando ? 'Lançando…' : `Lançar ${TIPOS.find((t) => t.tipo === tipo).label.toLowerCase()}`}
                  </button>
                </div>
              )}
            </form>
          )}
        </section>

        <section className="lancados">
          <h2 className="titulo-simples">Lançados em {mesLongo(mes).toLowerCase()}</h2>
          {!eventos ? <Carregando /> : grupos.length === 0 ? (
            <p className="vazio">Nada lançado neste mês. Quem não tem lançamento recebe o salário normal.</p>
          ) : grupos.map((g) => {
            const fechada = fechadas.includes(String(g.id));
            return (
              <article key={g.id} className="lancado">
                <header><h3>{g.nome}</h3><strong>{comSinal(g.efeito)}</strong></header>
                <ul>
                  {g.itens.map((ev) => {
                    const detalhe = [ev.quantidade_horas && `${Number(ev.quantidade_horas)}h${ev.percentual_adicional ? ` a ${Number(ev.percentual_adicional)}%` : ''}`, ev.descricao].filter(Boolean).join(', ');
                    return (
                      <li key={ev.id}>
                        <span className={`sinal-valor ${SOMA[ev.tipo] ? 'soma' : ''}`} aria-hidden="true">{SOMA[ev.tipo] ? '+' : '−'}</span>
                        <span><strong>{ROTULOS.evento[ev.tipo]}</strong><small>{dataBR(ev.data_lancamento).slice(0, 5)}{detalhe && `, ${detalhe}`}</small></span>
                        <span className="num">{comSinal((SOMA[ev.tipo] ? 1 : -1) * Number(ev.valor))}</span>
                        {!fechada && (
                          <button className="btn-link perigo" onClick={() => excluir(ev)} aria-label={`Excluir ${ROTULOS.evento[ev.tipo].toLowerCase()} de ${g.nome}`}>Excluir</button>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {fechada && <small>Folha fechada: reabra-a para mudar os lançamentos.</small>}
              </article>
            );
          })}
        </section>
      </div>
    </>
  );
}
