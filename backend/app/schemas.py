import json
import re
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from .config import SENHA_MINIMA
from .models import (
    NaturezaBeneficio,
    PerfilUsuario,
    SegurancaSmtp,
    StatusFolha,
    TipoReajuste,
    TipoBeneficio,
    TipoContrato,
    TipoEvento,
    TipoPagamento,
)

MesAno = Annotated[str, StringConstraints(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
Valor = Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=2)]
# Divisor do valor-hora das horas extras (LC 150/2015 permite até 220)
HorasMensais = Annotated[Decimal, Field(gt=0, le=220, max_digits=6, decimal_places=2)]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Autenticação / usuários ----------

class LoginIn(BaseModel):
    email: str = Field(max_length=160)
    senha: str = Field(max_length=128)


class TrocaSenhaIn(BaseModel):
    senha_atual: str = Field(max_length=128)
    senha_nova: str = Field(min_length=SENHA_MINIMA, max_length=72)


class UsuarioOut(ORM):
    id: int
    nome: str
    email: str
    perfil: PerfilUsuario
    ativo: bool
    trocar_senha: bool = False


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    usuario: UsuarioOut


class UsuarioCreate(BaseModel):
    nome: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=3, max_length=160)
    senha: str = Field(min_length=SENHA_MINIMA, max_length=72)
    perfil: PerfilUsuario = PerfilUsuario.padrao
    ativo: bool = True

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        return v.strip().lower()


class UsuarioUpdate(BaseModel):
    nome: Optional[str] = Field(default=None, min_length=2, max_length=120)
    email: Optional[str] = Field(default=None, min_length=3, max_length=160)
    senha: Optional[str] = Field(default=None, min_length=SENHA_MINIMA, max_length=72)
    perfil: Optional[PerfilUsuario] = None
    ativo: Optional[bool] = None

    @field_validator("email")
    @classmethod
    def _email(cls, v: Optional[str]) -> Optional[str]:
        return v.strip().lower() if v else v


# ---------- Trabalhadores ----------

def _validar_cpf(v: str) -> str:
    cpf = re.sub(r"\D", "", v or "")
    if len(cpf) != 11 or cpf == cpf[0] * 11:
        raise ValueError("CPF inválido")
    for pos in (9, 10):
        soma = sum(int(cpf[i]) * (pos + 1 - i) for i in range(pos))
        digito = (soma * 10) % 11 % 10
        if digito != int(cpf[pos]):
            raise ValueError("CPF inválido")
    return cpf


def _validar_dias_semana(v: str) -> str:
    dias = sorted(set(v or ""))
    if not dias or any(d not in "1234567" for d in dias):
        raise ValueError("Informe ao menos um dia da semana (1 = segunda ... 7 = domingo)")
    return "".join(dias)


DiaPagamento = Annotated[int, Field(ge=1, le=31)]


def validar_dias_pagamento(m):
    """Dia útil vai até 24 (fevereiro tem 24 dias de segunda a sábado); adiantamento acordado exige o dia."""
    for dia, util, rotulo in ((m.dia_pagamento_salario, m.salario_dia_util, "salário"),
                              (m.dia_pagamento_adiantamento, m.adiantamento_dia_util, "adiantamento")):
        if dia and util and dia > 24:
            raise ValueError(f"Dia útil de pagamento do {rotulo} deve ser de 1 a 24")
    if m.adiantamento_acordado and not m.dia_pagamento_adiantamento:
        raise ValueError("Informe o dia de pagamento do adiantamento")
    return m


class TrabalhadorBase(BaseModel):
    nome: str = Field(min_length=2, max_length=120)
    cpf: str
    tipo_contrato: TipoContrato
    salario_base: Valor
    data_admissao: date
    ativo: bool = True
    dias_semana_trabalho: str = "12345"
    dia_pagamento_salario: DiaPagamento = 5
    salario_dia_util: bool = True
    adiantamento_acordado: bool = False
    dia_pagamento_adiantamento: Optional[DiaPagamento] = None
    adiantamento_dia_util: bool = False
    funcao: Optional[str] = Field(default=None, max_length=120)
    objeto_contrato_id: int
    horas_mensais: HorasMensais = Decimal("200")

    @model_validator(mode="after")
    def _pagamentos(self):
        return validar_dias_pagamento(self)

    @field_validator("cpf")
    @classmethod
    def _cpf(cls, v: str) -> str:
        return _validar_cpf(v)

    @field_validator("dias_semana_trabalho")
    @classmethod
    def _dias_semana(cls, v: str) -> str:
        return _validar_dias_semana(v)


class TrabalhadorCreate(TrabalhadorBase):
    pass


class TrabalhadorUpdate(BaseModel):
    nome: Optional[str] = Field(default=None, min_length=2, max_length=120)
    cpf: Optional[str] = None
    tipo_contrato: Optional[TipoContrato] = None
    salario_base: Optional[Valor] = None
    data_admissao: Optional[date] = None
    ativo: Optional[bool] = None
    dias_semana_trabalho: Optional[str] = None
    dia_pagamento_salario: Optional[DiaPagamento] = None
    salario_dia_util: Optional[bool] = None
    adiantamento_acordado: Optional[bool] = None
    dia_pagamento_adiantamento: Optional[DiaPagamento] = None
    adiantamento_dia_util: Optional[bool] = None
    funcao: Optional[str] = Field(default=None, max_length=120)
    objeto_contrato_id: Optional[int] = None
    horas_mensais: Optional[HorasMensais] = None

    @field_validator("cpf")
    @classmethod
    def _cpf(cls, v: Optional[str]) -> Optional[str]:
        return _validar_cpf(v) if v is not None else v

    @field_validator("dias_semana_trabalho")
    @classmethod
    def _dias_semana(cls, v: Optional[str]) -> Optional[str]:
        return _validar_dias_semana(v) if v is not None else v


class ObjetoContratoIn(BaseModel):
    descricao: str = Field(min_length=3, max_length=120)
    ativo: bool = True

    @field_validator("descricao")
    @classmethod
    def _descricao(cls, v: str) -> str:
        return " ".join(v.split())


class ObjetoContratoOut(ORM):
    id: int
    descricao: str
    ativo: bool
    trabalhadores: int = 0  # quantos trabalhadores usam este objeto


class BeneficioIn(BaseModel):
    tipo: TipoBeneficio
    natureza: NaturezaBeneficio = NaturezaBeneficio.provento
    descricao: Optional[str] = Field(default=None, max_length=120)
    valor: Valor
    vigencia_inicio: date


class BeneficioOut(ORM):
    id: int
    trabalhador_id: int
    tipo: TipoBeneficio
    natureza: NaturezaBeneficio
    descricao: Optional[str]
    valor: Decimal
    vigencia_inicio: date


class TrabalhadorOut(ORM):
    id: int
    nome: str
    cpf: str
    tipo_contrato: TipoContrato
    salario_base: Decimal
    data_admissao: date
    ativo: bool
    dias_semana_trabalho: str
    dia_pagamento_salario: int
    salario_dia_util: bool
    adiantamento_acordado: bool
    dia_pagamento_adiantamento: Optional[int]
    adiantamento_dia_util: bool
    funcao: Optional[str]
    objeto_contrato_id: Optional[int]
    objeto_contrato: str
    horas_mensais: Decimal


class TrabalhadorDetalheOut(TrabalhadorOut):
    beneficios: list[BeneficioOut] = []
    reajustes: list["ReajusteOut"] = []


# ---------- Reajustes salariais ----------

class ReajusteIn(BaseModel):
    vigencia: MesAno  # competência a partir da qual vale (AAAA-MM)
    tipo: TipoReajuste
    valor: Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=2)]
    motivo: Optional[str] = Field(default=None, max_length=160)

    @model_validator(mode="after")
    def _limite_percentual(self):
        if self.tipo == TipoReajuste.percentual and self.valor > 200:
            raise ValueError("Percentual de reajuste acima de 200%: confira o valor")
        return self


class ReajusteOut(ORM):
    id: int
    vigencia: date
    tipo: TipoReajuste
    valor_informado: Decimal
    salario_anterior: Decimal
    salario_novo: Decimal
    motivo: Optional[str]
    criado_em: datetime


# ---------- Empregador / contratante ----------

UFS = {"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR",
       "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"}


class ContratanteIn(BaseModel):
    nome: str = Field(min_length=2, max_length=120)
    cpf: Optional[str] = None
    telefone: Optional[str] = Field(default=None, max_length=20)
    email: Optional[str] = Field(default=None, max_length=160)
    cep: Optional[str] = None
    logradouro: Optional[str] = Field(default=None, max_length=160)
    numero: Optional[str] = Field(default=None, max_length=20)
    complemento: Optional[str] = Field(default=None, max_length=80)
    bairro: Optional[str] = Field(default=None, max_length=80)
    cidade: Optional[str] = Field(default=None, max_length=80)
    uf: Optional[str] = None

    @field_validator("*", mode="before")
    @classmethod
    def _vazio_para_none(cls, v):
        if isinstance(v, str):
            return v.strip() or None
        return v

    @field_validator("cpf")
    @classmethod
    def _cpf(cls, v: Optional[str]) -> Optional[str]:
        return _validar_cpf(v) if v else None

    @field_validator("cep")
    @classmethod
    def _cep(cls, v: Optional[str]) -> Optional[str]:
        if not v:
            return None
        cep = re.sub(r"\D", "", v)
        if len(cep) != 8:
            raise ValueError("CEP inválido")
        return cep

    @field_validator("uf")
    @classmethod
    def _uf(cls, v: Optional[str]) -> Optional[str]:
        if v and v.upper() not in UFS:
            raise ValueError("UF inválida")
        return v.upper() if v else None


class ContratanteOut(ORM):
    nome: str
    cpf: Optional[str]
    telefone: Optional[str]
    email: Optional[str]
    cep: Optional[str]
    logradouro: Optional[str]
    numero: Optional[str]
    complemento: Optional[str]
    bairro: Optional[str]
    cidade: Optional[str]
    uf: Optional[str]


# ---------- Eventos variáveis ----------

class EventoIn(BaseModel):
    trabalhador_id: int
    mes_ano: MesAno
    tipo: TipoEvento
    quantidade_horas: Optional[Annotated[Decimal, Field(gt=0, max_digits=8, decimal_places=2)]] = None
    percentual_adicional: Optional[Annotated[Decimal, Field(ge=0, le=300)]] = None
    valor: Optional[Valor] = None  # se omitido em hora_extra/falta, é calculado pelas horas (ou dias)
    quantidade_dias: Optional[int] = Field(default=None, ge=1, le=31)  # falta: salário do mês ÷ 30 × dias
    data_lancamento: Optional[date] = None
    descricao: Optional[str] = Field(default=None, max_length=255)


class EventoOut(ORM):
    id: int
    trabalhador_id: int
    mes_ano: str
    tipo: TipoEvento
    quantidade_horas: Optional[Decimal]
    percentual_adicional: Optional[Decimal]
    valor: Decimal
    data_lancamento: date
    descricao: Optional[str]


# ---------- Folha ----------

class CalcularFolhaIn(BaseModel):
    trabalhador_id: int
    mes_ano: MesAno
    # Dias trabalhados; igual aos dias do mês (28 a 31) = mês completo, salário cheio
    dias_trabalhados: int = Field(ge=0, le=31)
    # Dias úteis para o vale-transporte; se omitido, calcula pelo calendário do trabalhador
    dias_uteis: Optional[int] = Field(default=None, ge=0, le=31)


class DiasUteisOut(BaseModel):
    trabalhador_id: int
    dias_uteis: int
    tem_vt_diario: bool
    dias_no_mes: int
    dias_sugeridos: int  # mês completo, ou a partir da admissão no mês dela


class FolhaOut(ORM):
    id: int
    trabalhador_id: int
    trabalhador_nome: str
    tipo_contrato: TipoContrato
    mes_ano: str
    dias_trabalhados: int
    horas_mensais: Decimal
    dias_uteis: Optional[int]
    dias_ferias: int = 0
    desconto_ferias: Decimal = Decimal("0")
    salario_base: Decimal
    salario_proporcional: Decimal
    total_horas_extras: Decimal
    total_bonus: Decimal
    total_faltas: Decimal
    total_descontos_vales: Decimal
    total_beneficios: Decimal
    total_descontos_beneficios: Decimal
    inss_empregado: Decimal
    salario_bruto: Decimal
    total_proventos: Decimal
    total_descontos: Decimal
    encargos_recolher_guardar: Decimal
    salario_liquido: Decimal
    status: StatusFolha
    detalhamento: Optional[dict] = None
    calculado_em: Optional[datetime]
    fechado_em: Optional[datetime]
    pago_em: Optional[date]


class FolhaResumoOut(BaseModel):
    id: int
    trabalhador_id: int
    trabalhador_nome: str
    tipo_contrato: TipoContrato
    mes_ano: str
    dias_trabalhados: int
    dias_uteis: Optional[int]
    encargos_recolher_guardar: Decimal
    salario_liquido: Decimal
    status: StatusFolha
    pago_em: Optional[date]


class PagamentoFolhaIn(BaseModel):
    pago_em: date = Field(default_factory=date.today)


# ---------- Férias ----------

def _json(v):
    """Detalhamento gravado como texto JSON no banco."""
    return json.loads(v) if isinstance(v, str) else v


class GozoIn(BaseModel):
    historico_ferias_id: Optional[int] = None  # se omitido, abate do período mais antigo com saldo
    data_inicio: date
    dias: int = Field(ge=1, le=30)
    # Abono pecuniário: dias vendidos, até 1/3 dos dias do período (10 de 30)
    dias_abono: int = Field(default=0, ge=0, le=10)
    observacao: Optional[str] = Field(default=None, max_length=255)
    data_pagamento: Optional[date] = None  # padrão: 2 dias antes do início


class CalcularFeriasIn(BaseModel):
    data_pagamento: Optional[date] = None


class GozoOut(ORM):
    id: int
    historico_ferias_id: int
    data_inicio: date
    data_fim: date
    dias: int
    dias_abono: int = 0
    observacao: Optional[str]
    # Pagamento (vazio enquanto não calculado)
    data_pagamento: Optional[date] = None
    salario_base: Optional[Decimal] = None
    media_variaveis: Optional[Decimal] = None
    valor_ferias: Optional[Decimal] = None
    valor_terco: Optional[Decimal] = None
    valor_abono: Optional[Decimal] = None  # abono pecuniário + 1/3 sobre ele
    inss: Optional[Decimal] = None
    encargos: Optional[Decimal] = None
    liquido: Optional[Decimal] = None
    detalhamento: Optional[dict] = None
    pago_em: Optional[date] = None

    @field_validator("detalhamento", mode="before")
    @classmethod
    def _detalhamento(cls, v):
        return _json(v)


class PagamentoFeriasOut(GozoOut):
    trabalhador_id: int
    trabalhador_nome: str
    tipo_contrato: TipoContrato
    periodo_aquisitivo_inicio: date
    periodo_aquisitivo_fim: date


class PeriodoFeriasOut(ORM):
    id: int
    periodo_aquisitivo_inicio: date
    periodo_aquisitivo_fim: date
    dias_adquiridos: int
    dias_gozados: int
    saldo_dias: int
    completo: bool
    limite_concessivo: date
    situacao: str
    gozos: list[GozoOut] = []


class FeriasTrabalhadorOut(BaseModel):
    trabalhador_id: int
    trabalhador_nome: str
    tipo_contrato: TipoContrato
    data_admissao: date
    saldo_total: int
    saldo_vencido: int
    periodo_atual: Optional[PeriodoFeriasOut]
    alertas: list[str]
    periodos: list[PeriodoFeriasOut]


# ---------- 13º salário ----------

class DecimoTerceiroIn(BaseModel):
    trabalhador_id: int
    ano: int = Field(ge=2000, le=2100)
    parcela: Literal[1, 2]
    data_pagamento: Optional[date] = None  # padrão: 30/11 (1ª) ou 20/12 (2ª)


class DecimoTerceiroOut(ORM):
    id: int
    trabalhador_id: int
    trabalhador_nome: str
    tipo_contrato: TipoContrato
    ano: int
    parcela: int
    avos: int
    salario_base: Decimal
    media_variaveis: Decimal
    valor_integral: Decimal
    valor_bruto: Decimal
    adiantamento: Decimal
    inss: Decimal
    encargos: Decimal
    liquido: Decimal
    data_pagamento: date
    pago_em: Optional[date]
    detalhamento: Optional[dict] = None

    @field_validator("detalhamento", mode="before")
    @classmethod
    def _detalhamento(cls, v):
        return _json(v)


class DecimoTerceiroPreviaOut(BaseModel):
    trabalhador_id: int
    trabalhador_nome: str
    tipo_contrato: TipoContrato
    avos: int
    salario_base: Decimal
    media_variaveis: Decimal
    valor_integral: Decimal
    parcelas: list[DecimoTerceiroOut]


# ---------- Tabela do INSS ----------

class FaixaInssIn(BaseModel):
    teto: Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=2)]
    aliquota: Annotated[Decimal, Field(gt=0, le=100, max_digits=5, decimal_places=2)]  # em %


class FaixaInssOut(ORM):
    teto: Decimal
    aliquota: Decimal


class TabelaInssIn(BaseModel):
    vigencia_inicio: date
    descricao: Optional[str] = Field(default=None, max_length=120)
    faixas: list[FaixaInssIn] = Field(min_length=1, max_length=10)

    @field_validator("vigencia_inicio")
    @classmethod
    def _primeiro_dia(cls, v: date) -> date:
        return v.replace(day=1)  # a tabela vale para a competência inteira

    @field_validator("faixas")
    @classmethod
    def _crescentes(cls, faixas: list[FaixaInssIn]) -> list[FaixaInssIn]:
        tetos = [f.teto for f in faixas]
        if tetos != sorted(tetos) or len(set(tetos)) != len(tetos):
            raise ValueError("Os tetos das faixas devem ser crescentes e diferentes entre si")
        return faixas


class TabelaInssOut(ORM):
    id: int
    vigencia_inicio: date
    descricao: Optional[str]
    faixas: list[FaixaInssOut]
    vigente: bool = False


# ---------- Avisos de pagamento ----------

class ConfigNotificacoesIn(BaseModel):
    antecedencias: str = Field(default="3,1", max_length=40)
    email_ativo: bool = False
    destinatarios: Optional[str] = Field(default=None, max_length=500)
    hora_envio: int = Field(default=8, ge=0, le=23)
    smtp_host: Optional[str] = Field(default=None, max_length=160)
    smtp_porta: int = Field(default=587, ge=1, le=65535)
    smtp_seguranca: SegurancaSmtp = SegurancaSmtp.starttls
    smtp_usuario: Optional[str] = Field(default=None, max_length=160)
    smtp_senha: Optional[str] = Field(default=None, max_length=255)  # vazio = manter a atual
    smtp_remetente: Optional[str] = Field(default=None, max_length=160)

    @field_validator("antecedencias")
    @classmethod
    def _antecedencias(cls, v: str) -> str:
        partes = [p.strip() for p in v.replace(";", ",").split(",") if p.strip()]
        if not partes or any(not p.isdigit() or int(p) > 60 for p in partes):
            raise ValueError("Antecedências: números de 0 a 60 separados por vírgula (ex.: 3,1)")
        return ",".join(str(n) for n in sorted({int(p) for p in partes}, reverse=True))

    @model_validator(mode="after")
    def _email_completo(self):
        if self.email_ativo and (not self.smtp_host or not (self.destinatarios or "").strip()):
            raise ValueError("Para ativar o e-mail, informe o servidor SMTP e ao menos um destinatário")
        return self


class ConversaTelegram(BaseModel):
    id: int
    nome: str = Field(min_length=1, max_length=120)


class TelegramTokenIn(BaseModel):
    token: Optional[str] = Field(default=None, max_length=120)  # vazio = usar o já salvo

    @field_validator("token")
    @classmethod
    def _token(cls, v: Optional[str]) -> Optional[str]:
        v = (v or "").strip()
        if v and not re.fullmatch(r"\d{5,20}:[A-Za-z0-9_-]{30,90}", v):
            raise ValueError("Token do Telegram inválido: copie a linha inteira enviada pelo BotFather")
        return v or None


class TelegramIn(TelegramTokenIn):
    ativo: bool = False
    valores: bool = False
    conversas: list[ConversaTelegram] = Field(default_factory=list, max_length=20)


class TelegramConversasOut(BaseModel):
    bot: str
    conversas: list[ConversaTelegram]


class ConfigNotificacoesOut(ORM):
    antecedencias: str
    email_ativo: bool
    destinatarios: Optional[str]
    hora_envio: int
    smtp_host: Optional[str]
    smtp_porta: int
    smtp_seguranca: SegurancaSmtp
    smtp_usuario: Optional[str]
    smtp_senha_definida: bool
    smtp_remetente: Optional[str]
    token_calendario: Optional[str]
    ultimo_envio_em: Optional[datetime]
    ultimo_erro: Optional[str]
    telegram_ativo: bool
    telegram_token_definido: bool
    telegram_conversas: list[ConversaTelegram]
    telegram_valores: bool
    telegram_ultimo_envio_em: Optional[datetime]
    telegram_ultimo_erro: Optional[str]


class ProximoPagamentoOut(BaseModel):
    trabalhador_id: int
    trabalhador_nome: str
    tipo: TipoPagamento
    data: date
    competencia: str
    dias_faltando: int
