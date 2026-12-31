import secrets
from datetime import date, timedelta

from anyio import to_thread
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import exigir_admin, usuario_atual
from ..models import ConfigNotificacoes, PerfilUsuario, Usuario
from ..schemas import (
    ConfigNotificacoesIn,
    ConfigNotificacoesOut,
    ProximoPagamentoOut,
    TelegramConversasOut,
    TelegramIn,
    TelegramTokenIn,
)
from ..services import notificacoes as servico
from ..services import telegram
from ..services.pagamentos import pagamentos_entre

router = APIRouter(prefix="/notificacoes", tags=["Avisos de pagamento"])
# Link de assinatura do calendário: aberto pelo app de agenda, sem login (protegido pelo token)
publico = APIRouter(prefix="/notificacoes", tags=["Avisos de pagamento"])

autenticado = [Depends(usuario_atual)]
somente_admin = [Depends(exigir_admin)]


def _saida(config: ConfigNotificacoes) -> ConfigNotificacoesOut:
    calculados = {
        "smtp_senha_definida": bool(config.smtp_senha),
        "telegram_token_definido": bool(config.telegram_token),
        "telegram_conversas": config.telegram_conversas or [],
    }
    dados = {c: getattr(config, c) for c in ConfigNotificacoesOut.model_fields if c not in calculados}
    return ConfigNotificacoesOut(**dados, **calculados)


# Só o administrador vê o link secreto do calendário e os dados das contas de e-mail e Telegram
CAMPOS_RESTRITOS = {"token_calendario": None, "smtp_host": None, "smtp_usuario": None, "smtp_remetente": None,
                    "destinatarios": None, "ultimo_erro": None, "smtp_senha_definida": False,
                    "telegram_token_definido": False, "telegram_conversas": [], "telegram_ultimo_erro": None}


@router.get("/config", response_model=ConfigNotificacoesOut)
def ler_config(db: Session = Depends(get_db), usuario: Usuario = Depends(usuario_atual)):
    saida = _saida(servico.obter_config(db))
    if usuario.perfil != PerfilUsuario.admin:
        saida = saida.model_copy(update=CAMPOS_RESTRITOS)
    return saida


@router.put("/config", response_model=ConfigNotificacoesOut, dependencies=somente_admin)
def salvar_config(dados: ConfigNotificacoesIn, db: Session = Depends(get_db)):
    config = servico.obter_config(db)
    campos = dados.model_dump()
    senha = campos.pop("smtp_senha")
    if senha:  # a senha nunca volta para a tela; vazio mantém a atual
        config.smtp_senha = senha
    for campo, valor in campos.items():
        setattr(config, campo, valor.strip() if isinstance(valor, str) else valor)
    db.commit()
    return _saida(config)


@router.post("/teste", dependencies=somente_admin)
async def enviar_teste(db: Session = Depends(get_db)):
    config = servico.obter_config(db)
    try:
        await to_thread.run_sync(
            servico.enviar_email, config, "Folha doméstica: e-mail de teste",
            "Se você recebeu esta mensagem, os avisos de pagamento por e-mail estão funcionando.\n\n-- Folha Doméstica",
        )
    except Exception as erro:  # noqa: BLE001 - devolve o motivo (senha, porta, TLS...) para a tela
        raise HTTPException(status_code=400, detail=f"Falha ao enviar: {erro}")
    return {"mensagem": f"E-mail de teste enviado para {config.destinatarios}"}


@router.post("/telegram/conversas", response_model=TelegramConversasOut, dependencies=somente_admin)
def procurar_conversas(dados: TelegramTokenIn, db: Session = Depends(get_db)):
    """Confere o token e lista quem já mandou mensagem ao bot, para o administrador escolher."""
    token = dados.token or servico.obter_config(db).telegram_token
    if not token:
        raise HTTPException(status_code=400, detail="Informe o token do bot")
    try:
        bot, conversas = telegram.listar_conversas(token)
    except telegram.ErroTelegram as erro:
        raise HTTPException(status_code=400, detail=f"Telegram: {erro}")
    return TelegramConversasOut(bot=bot, conversas=conversas)


@router.put("/telegram", response_model=ConfigNotificacoesOut, dependencies=somente_admin)
def salvar_telegram(dados: TelegramIn, db: Session = Depends(get_db)):
    config = servico.obter_config(db)
    if dados.token:  # o token nunca volta para a tela; vazio mantém o atual
        config.telegram_token = dados.token
    if dados.ativo and not (config.telegram_token and dados.conversas):
        db.rollback()
        raise HTTPException(status_code=400, detail="Para ativar o Telegram, conecte o bot e escolha ao menos uma conversa")
    config.telegram_ativo = dados.ativo
    config.telegram_valores = dados.valores
    config.telegram_conversas = [c.model_dump() for c in dados.conversas]
    config.telegram_ultimo_erro = None
    db.commit()
    return _saida(config)


@router.delete("/telegram", response_model=ConfigNotificacoesOut, dependencies=somente_admin)
def desconectar_telegram(db: Session = Depends(get_db)):
    config = servico.obter_config(db)
    config.telegram_ativo = False
    config.telegram_token = config.telegram_conversas = config.telegram_ultimo_erro = None
    db.commit()
    return _saida(config)


@router.post("/telegram/teste", dependencies=somente_admin)
def testar_telegram(db: Session = Depends(get_db)):
    config = servico.obter_config(db)
    try:
        falha = telegram.enviar(config.telegram_token, config.telegram_conversas,
                                "Folha Doméstica: os avisos de pagamento vão chegar por aqui.")
    except telegram.ErroTelegram as erro:
        raise HTTPException(status_code=400, detail=f"Telegram: {erro}")
    if falha:
        raise HTTPException(status_code=400, detail=f"Telegram: parte dos envios falhou. {falha}")
    return {"mensagem": "Mensagem de teste enviada. Confira o Telegram."}


@router.post("/novo-link", response_model=ConfigNotificacoesOut, dependencies=somente_admin)
def gerar_link(db: Session = Depends(get_db)):
    """Gera (ou troca) o link de assinatura; o link anterior deixa de funcionar."""
    config = servico.obter_config(db)
    config.token_calendario = secrets.token_urlsafe(24)
    db.commit()
    return _saida(config)


@router.get("/proximos", response_model=list[ProximoPagamentoOut], dependencies=autenticado)
def proximos(dias: int = 45, db: Session = Depends(get_db)):
    hoje = date.today()
    return [
        ProximoPagamentoOut(
            trabalhador_id=p.trabalhador.id, trabalhador_nome=p.trabalhador.nome, tipo=p.tipo, data=p.data,
            competencia=p.competencia, dias_faltando=(p.data - hoje).days,
        )
        for p in pagamentos_entre(servico.trabalhadores_ativos(db), hoje, hoje + timedelta(days=min(dias, 400)))
    ]


def _calendario(db: Session, formato: str) -> Response:
    config = servico.obter_config(db)
    antecedencias = servico.lista_antecedencias(config.antecedencias)
    trabalhadores = servico.trabalhadores_ativos(db)
    if formato == "vcs":
        conteudo, tipo = servico.gerar_vcs(trabalhadores, antecedencias), "text/x-vcalendar"
    else:
        conteudo, tipo = servico.gerar_ics(trabalhadores, antecedencias), "text/calendar"
    return Response(
        content=conteudo.encode("utf-8"), media_type=f"{tipo}; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="pagamentos-folha.{formato}"'},
    )


@router.get("/calendario.ics", dependencies=autenticado)
def baixar_ics(db: Session = Depends(get_db)):
    return _calendario(db, "ics")


@router.get("/calendario.vcs", dependencies=autenticado)
def baixar_vcs(db: Session = Depends(get_db)):
    return _calendario(db, "vcs")


@publico.get("/assinatura/{token}.ics", include_in_schema=False)
def assinatura(token: str, db: Session = Depends(get_db)):
    config = servico.obter_config(db)
    if not config.token_calendario or not secrets.compare_digest(token, config.token_calendario):
        raise HTTPException(status_code=404, detail="Link de calendário inválido")
    return _calendario(db, "ics")
