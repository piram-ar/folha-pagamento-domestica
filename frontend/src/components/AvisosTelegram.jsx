import { useState } from 'react';
import { api } from '../api';
import { dataBR } from '../utils';
import { useAvisar, useConfirmar } from './feedback';
import { Campo } from './ui';

/** Liga os avisos a um bot do Telegram: token do BotFather, escolha de quem recebe e teste. */
export default function AvisosTelegram({ config, onMudar }) {
  const avisar = useAvisar();
  const confirmar = useConfirmar();
  const [token, setToken] = useState('');
  const [bot, setBot] = useState('');
  const [achadas, setAchadas] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const escolhidas = config.telegram_conversas;
  const conectado = config.telegram_token_definido;
  // Quem já recebe continua na lista mesmo sem ter falado com o bot nas últimas 24 h
  const conversas = [...escolhidas, ...(achadas || []).filter((a) => !escolhidas.some((e) => e.id === a.id))];

  const executar = async (acao) => {
    setOcupado(true);
    try { await acao(); } catch (e) { avisar({ erro: e.message }); } finally { setOcupado(false); }
  };
  const gravar = async (mudanca) => onMudar(await api.put('/notificacoes/telegram', {
    ativo: config.telegram_ativo, valores: config.telegram_valores, conversas: escolhidas, ...mudanca,
  }));

  const procurar = (e) => {
    e?.preventDefault();
    executar(async () => {
      const r = await api.post('/notificacoes/telegram/conversas', { token: token || null });
      if (token) { await gravar({ token }); setToken(''); }  // só guarda um token que o Telegram aceitou
      setBot(r.bot);
      setAchadas(r.conversas);
    });
  };
  const alternar = (conversa) => executar(async () => {
    const nova = escolhidas.some((c) => c.id === conversa.id) ? escolhidas.filter((c) => c.id !== conversa.id) : [...escolhidas, conversa];
    // Escolher a primeira pessoa já liga os avisos; tirar a última desliga
    await gravar({ conversas: nova, ativo: nova.length > 0 && (config.telegram_ativo || escolhidas.length === 0) });
  });
  const testar = () => executar(async () => avisar({ sucesso: (await api.post('/notificacoes/telegram/teste')).mensagem }));
  const desconectar = async () => {
    if (!await confirmar({ titulo: 'Desconectar o Telegram?', texto: 'O token e a lista de quem recebe são apagados daqui. O bot continua existindo no Telegram.', acao: 'Desconectar', perigo: true })) return;
    executar(async () => { onMudar(await api.del('/notificacoes/telegram')); setAchadas(null); setBot(''); });
  };

  return (
    <section className={`painel telegram ${config.telegram_ativo ? 'ligado' : ''}`}>
      <div className="telegram-titulo">
        <h2 className="titulo-simples">Aviso pelo Telegram</h2>
        <span className={`badge ${config.telegram_ativo ? 'verde' : 'neutro'}`}>{config.telegram_ativo ? 'Ligado' : 'Desligado'}</span>
      </div>

      {!conectado && (
        <form onSubmit={procurar}>
          <ol className="passos">
            <li>No Telegram, abra o <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a>, envie <strong>/newbot</strong> e siga as perguntas.</li>
            <li>Copie o token que ele devolver e cole aqui. Ele funciona como uma senha: não o envie a ninguém.</li>
          </ol>
          <div className="linha-form">
            <Campo label="Token do bot">
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" placeholder="123456789:AA…" required />
            </Campo>
            <button className="btn primario" disabled={ocupado}>{ocupado ? 'Conectando…' : 'Conectar'}</button>
          </div>
        </form>
      )}

      {conectado && (
        <>
          <h3>Quem recebe</h3>
          {achadas && !achadas.length && (
            <p className="alerta aviso">Ninguém falou com o bot nas últimas 24 horas. Envie uma mensagem a ele e procure de novo.</p>
          )}
          {conversas.length > 0 && (
            <div className="telegram-conversas">
              {conversas.map((c) => (
                <label key={c.id} className="checkbox">
                  <input type="checkbox" disabled={ocupado} checked={escolhidas.some((e) => e.id === c.id)} onChange={() => alternar(c)} /> {c.nome}
                </label>
              ))}
            </div>
          )}
          <p className="dica">
            Para incluir alguém, peça que a pessoa abra {bot ? <a href={`https://t.me/${bot}`} target="_blank" rel="noreferrer">@{bot}</a> : 'o bot'} e
            toque em <strong>Iniciar</strong>. Depois procure e marque o nome. Marque só quem você conhece: qualquer pessoa pode escrever a um bot.
          </p>
          <label className="checkbox">
            <input type="checkbox" disabled={ocupado} checked={config.telegram_valores} onChange={(e) => executar(() => gravar({ valores: e.target.checked }))} />
            Mostrar o valor líquido na mensagem
          </label>
          <p className="dica">As mensagens passam pelos servidores do Telegram. Sem os valores, vão só o nome, a data e a situação da folha.</p>
          <div className="acoes">
            <button type="button" className={`btn ${escolhidas.length ? '' : 'primario'}`} onClick={procurar} disabled={ocupado}>Procurar conversas</button>
            {escolhidas.length > 0 && <button type="button" className="btn" onClick={testar} disabled={ocupado}>Enviar teste</button>}
            {escolhidas.length > 0 && (
              <button type="button" className="btn" disabled={ocupado} onClick={() => executar(() => gravar({ ativo: !config.telegram_ativo }))}>
                {config.telegram_ativo ? 'Pausar avisos' : 'Ligar avisos'}
              </button>
            )}
            <button type="button" className="btn-link perigo" onClick={desconectar} disabled={ocupado}>Desconectar</button>
          </div>
        </>
      )}
      {config.telegram_ultimo_envio_em && (
        <p className="dica">Último aviso enviado em {dataBR(config.telegram_ultimo_envio_em)} às {config.telegram_ultimo_envio_em.slice(11, 16)}.</p>
      )}
      {config.telegram_ultimo_erro && <div className="alerta erro">Última falha de envio: {config.telegram_ultimo_erro}</div>}
    </section>
  );
}
