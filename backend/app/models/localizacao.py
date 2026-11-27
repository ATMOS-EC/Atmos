from pydantic import BaseModel, Field, field_validator


class LocalizacaoCriar(BaseModel):
    """Cadastro de uma localização geográfica no site."""

    nome: str = Field(..., min_length=1, max_length=120)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    definir_ativa: bool = True
    estacao_id: str | None = Field(default=None, max_length=20)

    @field_validator("nome")
    @classmethod
    def validar_nome(cls, valor: str) -> str:
        limpo = valor.strip()
        if not limpo:
            raise ValueError("O nome da localização não pode ser vazio.")
        return limpo


class LocalizacaoAtivaDefinir(BaseModel):
    """Define qual localização cadastrada está ativa no site para atrelar novas leituras."""

    localizacao_id: int = Field(..., ge=1)
    estacao_id: str | None = Field(default=None, max_length=20)
