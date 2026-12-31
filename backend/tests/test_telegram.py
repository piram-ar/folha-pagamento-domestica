"""Avisos pelo Telegram: canais independentes, token protegido e acesso só do administrador. Não acessa a internet."""
import io
import os
import sys
import tempfile
import urllib.error
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

import pytest

os.environ.setdefault("DATABASE_URL", "sqlite:///" + tempfile.mkdtemp().replace("\\", "/") + "/t.db")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.database import Base, get_db  # noqa: E402
from app.deps import usuario_atual  # noqa: E402
from app.models import FolhaPagamento, ObjetoContrato, PerfilUsuario, Trabalhador, Usuario  # noqa: E402
from app.routers import notificacoes as rotas  # noqa: E402
from app.services import notificacoes as servico  # noqa: E402
from app.services import telegram  # noqa: E402

TOKEN = "123456789:" + "A" * 35
VESPERA = datetime(2026, 11, 5, 9)  # o 5º dia útil de novembro/2026 (2 é feriado) é 07/11


@pytest.fixture
def db():
    motor = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(motor)
    with sessionmaker(motor)() as sessao:
        objeto = ObjetoContrato(descricao="Serviços")
        sessao.add(objeto)
        sessao.flush()
        sessao.add(Trabalhador(nome="Maria", cpf="52998224725", tipo_contrato="sem_registro", salario_base=Decimal(1800),
                               data_admissao=date(2024, 1, 2), objeto_contrato_id=objeto.id))
        sessao.commit()
        yield sessao


@pytest.fixture
def config(db):
    c = servico.obter_config(db)
    c.telegram_ativo, c.telegram_token = True, TOKEN
    c.telegram_conversas = [{"id": 1, "nome": "Ana"}, {"id": 2, "nome": "Beto"}]
    db.commit()
    return c


@pytest.fixture
def enviadas(monkeypatch):
    lista = []
    monkeypatch.setattr(telegram, "_chamar", lambda _t, metodo, dados=None: lista.append((dados["chat_id"], dados["text"])))
    return lista


def _cliente(db, perfil):
    app = FastAPI()
    app.include_router(rotas.router)
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[usuario_atual] = lambda: Usuario(id=1, perfil=perfil)
    return TestClient(app)


def test_envia_uma_vez_para_cada_conversa(db, config, enviadas):
    assert servico.enviar_avisos_do_dia(db, VESPERA) == 1
    assert [c for c, _ in enviadas] == [1, 2] and "Maria" in enviadas[0][1]
    assert servico.enviar_avisos_do_dia(db, VESPERA) == 0 and len(enviadas) == 2
    assert config.telegram_ultimo_envio_em == VESPERA and config.telegram_ultimo_erro is None


def test_espera_o_horario_configurado(db, config, enviadas):
    assert servico.enviar_avisos_do_dia(db, VESPERA.replace(hour=7)) == 0 and enviadas == []


def test_valores_so_quando_pedido(db, config, enviadas):
    t = db.query(Trabalhador).one()
    db.add(FolhaPagamento(trabalhador_id=t.id, mes_ano="2026-10", dias_trabalhados=31, horas_mensais=200, salario_base=1800,
                          salario_proporcional=1800,
                          salario_bruto=1800, salario_liquido=Decimal("1741.94")))
    db.commit()
    p = [p for p, _ in servico.avisos_pendentes(db, config, VESPERA.date())][0]
    assert "1.741,94" not in servico._linha_aviso(db, p, VESPERA.date(), com_valores=False)
    assert "1.741,94" in servico._linha_aviso(db, p, VESPERA.date(), com_valores=True)
    servico.enviar_avisos_do_dia(db, VESPERA)
    assert "1.741,94" not in enviadas[0][1]


def test_falha_do_email_nao_atrapalha_nem_repete_o_telegram(db, config, enviadas, monkeypatch):
    config.email_ativo = True
    db.commit()
    def falhar(*_):
        raise OSError("SMTP fora do ar")
    monkeypatch.setattr(servico, "enviar_email", falhar)
    with pytest.raises(RuntimeError, match="SMTP"):
        servico.enviar_avisos_do_dia(db, VESPERA)
    assert len(enviadas) == 2 and config.ultimo_erro and config.telegram_ultimo_erro is None
    emails = []
    monkeypatch.setattr(servico, "enviar_email", lambda *a: emails.append(a))
    assert servico.enviar_avisos_do_dia(db, VESPERA) == 1  # só o e-mail que faltava
    assert len(emails) == 1 and len(enviadas) == 2


def test_falha_parcial_nao_reenvia_a_quem_recebeu(db, config, monkeypatch):
    recebidas = []
    def chamar(_t, _m, dados):
        if dados["chat_id"] == 2:
            raise telegram.ErroTelegram("bloqueou o bot")
        recebidas.append(dados["chat_id"])
    monkeypatch.setattr(telegram, "_chamar", chamar)
    servico.enviar_avisos_do_dia(db, VESPERA)
    servico.enviar_avisos_do_dia(db, VESPERA)
    assert recebidas == [1] and "Beto" in config.telegram_ultimo_erro


@pytest.mark.parametrize("erro", [
    urllib.error.HTTPError(f"https://api.telegram.org/bot{TOKEN}/x", 401, "Unauthorized", {}, io.BytesIO(b"{}")),
    urllib.error.HTTPError(f"https://api.telegram.org/bot{TOKEN}/x", 500, "Erro", {}, io.BytesIO(b"nao e json")),
    urllib.error.URLError("sem rede"), TimeoutError(),
])
def test_erro_nunca_mostra_o_token(monkeypatch, erro):
    def falhar(*_a, **_k):
        raise erro
    monkeypatch.setattr(telegram.urllib.request, "urlopen", falhar)
    with pytest.raises(telegram.ErroTelegram) as e:
        telegram._chamar(TOKEN, "getMe")
    assert TOKEN not in str(e.value) and str(e.value)


def test_lista_conversas_sem_repetir(monkeypatch):
    novidades = [{"message": {"chat": {"id": 7, "first_name": "Ana", "last_name": "Lima", "username": "ana"}}},
                 {"message": {"chat": {"id": 7, "first_name": "Ana", "last_name": "Lima", "username": "ana"}}},
                 {"my_chat_member": {"chat": {"id": -5, "title": "Casa"}}}, {"poll": {}}]
    monkeypatch.setattr(telegram, "_chamar", lambda _t, m, dados=None: {"username": "folha_bot"} if m == "getMe" else novidades)
    assert telegram.listar_conversas(TOKEN) == ("folha_bot", [{"id": 7, "nome": "Ana Lima (@ana)"}, {"id": -5, "nome": "Casa"}])


def test_rotas_so_para_admin_e_token_nunca_volta(db, config):
    comum, admin = _cliente(db, PerfilUsuario.padrao), _cliente(db, PerfilUsuario.admin)
    for metodo, rota in [("put", ""), ("delete", ""), ("post", "/teste"), ("post", "/conversas")]:
        assert comum.request(metodo, f"/notificacoes/telegram{rota}", json={}).status_code == 403
    visto = comum.get("/notificacoes/config").json()
    assert visto["telegram_conversas"] == [] and visto["telegram_token_definido"] is False
    r = admin.get("/notificacoes/config")
    assert r.json()["telegram_token_definido"] is True and TOKEN not in r.text


def test_salvar_validar_e_desconectar(db):
    admin = _cliente(db, PerfilUsuario.admin)
    conversa = [{"id": 1, "nome": "Ana"}]
    assert admin.put("/notificacoes/telegram", json={"ativo": True, "conversas": conversa}).status_code == 400  # sem token
    assert admin.put("/notificacoes/telegram", json={"token": "http://x/../y"}).status_code == 422
    assert admin.put("/notificacoes/telegram", json={"ativo": True, "token": TOKEN}).status_code == 400  # sem conversa
    assert admin.get("/notificacoes/config").json()["telegram_token_definido"] is False
    assert admin.put("/notificacoes/telegram", json={"ativo": True, "token": TOKEN, "conversas": conversa}).status_code == 200
    r = admin.put("/notificacoes/telegram", json={"ativo": True, "conversas": conversa})  # token vazio mantém o atual
    assert r.json()["telegram_ativo"] and r.json()["telegram_token_definido"]
    r = admin.delete("/notificacoes/telegram").json()
    assert not r["telegram_ativo"] and not r["telegram_token_definido"] and r["telegram_conversas"] == []
