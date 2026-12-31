import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { MODO_APP } from '../plataforma';
import { SeletorTema } from '../tema';
import { Carregando, LimiteErro, Modal } from './ui';

// Sempre à vista: a rotina do mês e as pessoas
const ROTINA = [
  { to: '/', label: 'Início', curto: 'Início', end: true, icone: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z' },
  { to: '/lancamentos', label: 'Lançamentos', curto: 'Lançar', icone: 'M12 5v14M5 12h14' },
  { to: '/folha', label: 'Folha', curto: 'Folha', icone: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6' },
  { to: '/ferias', label: 'Férias', curto: 'Férias', icone: 'M4 7h16v13H4zM4 11h16M9 3v6M15 3v6' },
];
const PESSOAS = { to: '/trabalhadores', label: 'Trabalhadores', nota: 'Cadastro, salário e benefícios', icone: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 3.5a4 4 0 0 1 0 7M18 14.5a5 5 0 0 1 4 4.5v2' };
// Mexe-se raramente: ficam juntos em "Ajustes", cada um dizendo para que serve
const AJUSTES = [
  { to: '/contratante', label: 'Empregador', nota: 'Dados que saem nos recibos', icone: 'M3 10.5 12 3l9 7.5V21H3zM9 21v-6h6v6' },
  { to: '/objetos-contrato', label: 'Objetos do contrato', nota: 'Funções e serviços contratados', icone: 'M4 7h16v13H4zM9 7V4h6v3M4 12h16' },
  { to: '/avisos', label: 'Avisos de pagamento', nota: 'Lembretes por e-mail e agenda', icone: 'M6 16V10a6 6 0 0 1 12 0v6l2 2H4zM10 21h4' },
  { to: '/inss', label: 'Tabela do INSS', nota: 'Faixas e alíquotas do ano', icone: 'M5 19 19 5M7.5 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4M16.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4' },
];
const USUARIOS = { to: '/usuarios', label: 'Usuários', nota: 'Quem pode entrar no sistema', icone: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1' };
// No app Android, cadastros e configurações ficam no navegador
const OPCOES_APP = [
  { to: '/avisos-celular', label: 'Avisos neste celular', nota: 'Lembretes no aparelho', icone: AJUSTES[2].icone },
  { to: '/servidor', label: 'Servidor', nota: 'Endereço do Raspberry Pi', icone: 'M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01' },
];
const MINHA_SENHA = { to: '/senha', label: 'Minha senha' };

function Icone({ d }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** Ao trocar de tela: título da aba, volta ao topo e leva o foco ao conteúdo (leitores de tela anunciam a mudança). */
function useTrocaDeTela(pathname, ligacoes) {
  const principal = useRef(null);
  const primeira = useRef(true);
  useEffect(() => {
    const atual = ligacoes.find((l) => (l.end ? pathname === l.to : pathname.startsWith(l.to)));
    document.title = atual ? `${atual.label} · Folha Doméstica` : 'Folha Doméstica';
    if (primeira.current) { primeira.current = false; return; }
    window.scrollTo(0, 0);
    principal.current?.focus({ preventScroll: true });
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  return principal;
}

/** Painel de ajustes do computador: fecha com Esc, clique fora ou ao trocar de tela. */
function PainelAjustes({ ativo, pathname, children }) {
  const [aberto, setAberto] = useState(false);
  const caixa = useRef(null);
  const botao = useRef(null);
  useEffect(() => { setAberto(false); }, [pathname]);
  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e) => { if (!caixa.current.contains(e.target)) setAberto(false); };
    const tecla = (e) => { if (e.key === 'Escape') { setAberto(false); botao.current.focus(); } };
    document.addEventListener('pointerdown', fora);
    document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('pointerdown', fora); document.removeEventListener('keydown', tecla); };
  }, [aberto]);
  return (
    <div className="ajustes" ref={caixa}>
      <button ref={botao} type="button" className={`btn botao-ajustes ${ativo ? 'ativo' : ''}`} aria-expanded={aberto} aria-controls="painel-ajustes"
        onClick={() => setAberto(!aberto)}>
        Ajustes <Icone d="M6 9l6 6 6-6" />
      </button>
      {aberto && <div className="painel-ajustes" id="painel-ajustes">{children}</div>}
    </div>
  );
}

function Atalhos({ links }) {
  return (
    <div className="atalhos">
      {links.map((l) => (
        <NavLink key={l.to} to={l.to}>
          <Icone d={l.icone} />
          <span><strong>{l.label}</strong><small>{l.nota}</small></span>
        </NavLink>
      ))}
    </div>
  );
}

export default function Layout() {
  const { usuario, isAdmin, logout } = useAuth();
  const { pathname } = useLocation();
  const [maisAberto, setMaisAberto] = useState(false);
  const ajustes = MODO_APP ? OPCOES_APP : isAdmin ? [...AJUSTES, USUARIOS] : AJUSTES;
  const topo = MODO_APP ? ROTINA : [...ROTINA, PESSOAS];
  const noMais = MODO_APP ? ajustes : [PESSOAS, ...ajustes];
  const ativo = (lista) => lista.some((l) => pathname.startsWith(l.to));
  const principal = useTrocaDeTela(pathname, [...topo, ...ajustes, MINHA_SENHA]);

  const sessao = (
    <div className="sessao">
      <SeletorTema />
      <div>
        <strong>{usuario.nome}</strong>
        <Link to={MINHA_SENHA.to} className="btn-link">Minha senha</Link>
        <button className="btn-link" onClick={logout}>Sair</button>
      </div>
    </div>
  );

  return (
    <div className="app">
      <a className="pular" href="#conteudo">Pular para o conteúdo</a>
      <header className="topo">
        <Link to="/" className="marca"><Icone d="M12 2v20M2 12h20M5 5l14 14M19 5 5 19" />Folha Doméstica</Link>
        <nav aria-label="Menu principal">
          {topo.map((l) => <NavLink key={l.to} to={l.to} end={l.end}>{l.label}</NavLink>)}
        </nav>
        <PainelAjustes pathname={pathname} ativo={ativo([...ajustes, MINHA_SENHA])}>
          <Atalhos links={ajustes} />
          {sessao}
        </PainelAjustes>
      </header>

      <main className="conteudo" id="conteudo" ref={principal} tabIndex={-1}>
        {/* Trocar de tela limpa o erro; o menu continua de pé */}
        <LimiteErro key={pathname}><Suspense fallback={<Carregando />}><Outlet /></Suspense></LimiteErro>
      </main>

      <nav className="menu-inferior" aria-label="Menu">
        {ROTINA.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end}><Icone d={l.icone} />{l.curto}</NavLink>
        ))}
        <button className={ativo([...noMais, MINHA_SENHA]) ? 'ativo' : ''} onClick={() => setMaisAberto(true)}>
          <Icone d="M4 7h16M4 12h16M4 17h16" />Mais
        </button>
      </nav>

      {maisAberto && (
        <Modal titulo="Mais" onClose={() => setMaisAberto(false)} fecharFora>
          <div onClick={(e) => { if (e.target.closest('a')) setMaisAberto(false); }}>
            <Atalhos links={noMais} />
            {sessao}
          </div>
        </Modal>
      )}
    </div>
  );
}
