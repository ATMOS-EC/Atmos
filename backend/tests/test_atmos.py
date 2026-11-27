"""Suíte de testes automatizados do ATMOS (API, Contratos de Firmware e Front-End)."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
FIRMWARE_DIR = REPO_ROOT / "firmware" / "esp32"

sys.path.insert(0, str(BACKEND_DIR))

from app.main import app
from app.models.leitura import DadosSensores
from app.models.localizacao import LocalizacaoAtivaDefinir, LocalizacaoCriar
from app.controllers import leitura_controller, localizacao_controller


class FakePostgresStore:
    """Simula as tabelas PostgreSQL (leituras, localizacoes, estacao_localizacao_ativa) em memória."""

    def __init__(self):
        self.ddl_executado = False
        self.leituras = []
        self.localizacoes = []
        self.ativa_por_estacao = {}
        self._leitura_seq = 0
        self._loc_seq = 0
        self._relogio = datetime(2026, 11, 27, 14, 0, tzinfo=timezone(timedelta(hours=-3)))

    def _proximo_horario(self) -> datetime:
        self._relogio += timedelta(seconds=10)
        return self._relogio

    def execute(self, sql: str, params=()):
        q = " ".join(sql.split())

        if "CREATE TABLE IF NOT EXISTS localizacoes" in q:
            self.ddl_executado = True
            return _FakeCursor(None)

        if q.startswith("INSERT INTO leituras"):
            estacao_id, temp, umid, pressao, ar, lum, estacao_lookup = params
            loc_id = self.ativa_por_estacao.get(estacao_lookup)
            self._leitura_seq += 1
            self.leituras.append({
                "id_leitura": self._leitura_seq,
                "estacao_id": estacao_id,
                "temperatura": float(temp),
                "umidade": float(umid),
                "pressao": float(pressao),
                "qualidade_ar": float(ar),
                "luminosidade": int(lum),
                "localizacao_id": loc_id,
                "data_hora": self._proximo_horario(),
            })
            return _FakeCursor(None)

        if q.startswith("INSERT INTO localizacoes (nome, latitude, longitude)"):
            nome, lat, lon = params
            self._loc_seq += 1
            novo = {
                "id": self._loc_seq,
                "nome": nome,
                "latitude": float(lat),
                "longitude": float(lon),
                "criado_em": datetime.now(timezone.utc),
            }
            self.localizacoes.append(novo)
            return _FakeCursor(novo)

        if "FROM localizacoes WHERE id = %s" in q and q.startswith("SELECT"):
            (loc_id,) = params
            achado = next((l for l in self.localizacoes if l["id"] == loc_id), None)
            return _FakeCursor(achado)

        if "FROM localizacoes loc LEFT JOIN estacao_localizacao_ativa ela" in q:
            estacao_contagem, estacao_ativa = params
            id_ativa = self.ativa_por_estacao.get(estacao_ativa)
            saida = []
            for loc in self.localizacoes:
                eh_ativa = id_ativa == loc["id"]
                total = sum(
                    1
                    for lt in self.leituras
                    if lt["estacao_id"] == estacao_contagem and lt["localizacao_id"] == loc["id"]
                )
                saida.append({**loc, "ativa": eh_ativa, "total_leituras": total})
            saida.sort(key=lambda x: (not x["ativa"], x["nome"], -x["id"]))
            return _FakeCursor(saida)

        if "FROM estacao_localizacao_ativa ela JOIN localizacoes loc" in q:
            (estacao_id,) = params
            id_ativa = self.ativa_por_estacao.get(estacao_id)
            if not id_ativa:
                return _FakeCursor(None)
            loc = next((l for l in self.localizacoes if l["id"] == id_ativa), None)
            if not loc:
                return _FakeCursor(None)
            return _FakeCursor({**loc, "estacao_id": estacao_id, "atualizado_em": datetime.now(timezone.utc)})

        if q.startswith("INSERT INTO estacao_localizacao_ativa"):
            estacao_id, loc_id = params
            self.ativa_por_estacao[estacao_id] = loc_id
            return _FakeCursor(None)

        if q.startswith("DELETE FROM estacao_localizacao_ativa"):
            (estacao_id,) = params
            self.ativa_por_estacao.pop(estacao_id, None)
            return _FakeCursor(None)

        if q.startswith("DELETE FROM localizacoes WHERE id = %s"):
            (loc_id,) = params
            antes = len(self.localizacoes)
            self.localizacoes = [l for l in self.localizacoes if l["id"] != loc_id]
            for k, v in list(self.ativa_por_estacao.items()):
                if v == loc_id:
                    self.ativa_por_estacao[k] = None
            for lt in self.leituras:
                if lt["localizacao_id"] == loc_id:
                    lt["localizacao_id"] = None
            return _FakeCursor({"id": loc_id} if len(self.localizacoes) < antes else None)

        if "FROM leituras l LEFT JOIN localizacoes loc" in q:
            estacao_id = params[0]
            filtradas = [lt for lt in self.leituras if lt["estacao_id"] == estacao_id]
            if len(params) == 3:
                loc_filtro = params[1]
                limite = params[2]
                filtradas = [lt for lt in filtradas if lt["localizacao_id"] == loc_filtro]
            elif len(params) == 2:
                limite = params[1]
            else:
                limite = 1

            filtradas = sorted(filtradas, key=lambda x: x["data_hora"], reverse=True)[:limite]
            enriquecidas = []
            for lt in filtradas:
                loc = next((l for l in self.localizacoes if l["id"] == lt["localizacao_id"]), None)
                enriquecidas.append({
                    **lt,
                    "localizacao": loc["nome"] if loc else None,
                    "latitude": loc["latitude"] if loc else None,
                    "longitude": loc["longitude"] if loc else None,
                })

            if "LIMIT 1;" in q:
                return _FakeCursor(enriquecidas[0] if enriquecidas else None)
            return _FakeCursor(enriquecidas)

        raise AssertionError(f"SQL não mapeado no teste: {q}")


class _FakeCursor:
    def __init__(self, data):
        self._data = data

    def fetchone(self):
        return self._data

    def fetchall(self):
        return list(self._data or [])


class AtmosVerificationTests(unittest.TestCase):
    def setUp(self):
        import app.repositories.localizacao_repository as loc_repo

        loc_repo._esquema_verificado = False
        self.store = FakePostgresStore()

        @contextmanager
        def fake_conn():
            yield self.store

        self.p1 = patch("app.repositories.leitura_repository.obter_conexao", fake_conn)
        self.p2 = patch("app.repositories.localizacao_repository.obter_conexao", fake_conn)
        self.p1.start()
        self.p2.start()

    def tearDown(self):
        self.p1.stop()
        self.p2.stop()

    def test_01_remocao_completa_sensor_chuva_no_codigo(self):
        self.assertNotIn("chuva", DadosSensores.model_fields)
        self.assertEqual(
            set(DadosSensores.model_fields.keys()),
            {"estacao_id", "temperatura", "umidade", "pressao", "qualidade_ar", "luminosidade"},
        )

        arquivos_limpos = [
            REPO_ROOT / "frontend" / "index.html",
            REPO_ROOT / "frontend" / "script.js",
            REPO_ROOT / "frontend" / "style.css",
            REPO_ROOT / "firmware_esp32" / "firmware_esp32.ino",
            REPO_ROOT / "firmware_micropython" / "main.py",
        ]
        termos_proibidos = [
            "statusChuva",
            "graficoChuva",
            "Sensor de chuva",
            "chuva.svg",
            "chuva.png",
            "PIN_CHUVA",
            "alertaSeca",
            "chuvaResumo",
        ]
        for caminho in arquivos_limpos:
            conteudo = caminho.read_text(encoding="utf-8")
            for termo in termos_proibidos:
                self.assertNotIn(termo, conteudo, f"Termo '{termo}' ainda presente em {caminho.name}")

        self.assertFalse((REPO_ROOT / "frontend" / "img" / "chuva.svg").exists())
        self.assertFalse((REPO_ROOT / "frontend" / "img" / "chuva.png").exists())

    def test_02_rotas_openapi_registradas(self):
        schema = app.openapi()
        paths = set(schema["paths"].keys())
        esperadas = {
            "/",
            "/api/status",
            "/api/dados",
            "/api/historico",
            "/api/localizacoes",
            "/api/localizacoes/ativa",
            "/api/localizacoes/{localizacao_id}",
        }
        self.assertTrue(esperadas.issubset(paths), f"Faltando rotas: {esperadas - paths}")

    def test_03_validacao_pydantic_localizacao_e_compatibilidade_esp32(self):
        limpo = DadosSensores(
            estacao_id="ATMOS-01",
            temperatura=25.4,
            umidade=62.0,
            pressao=1012.3,
            qualidade_ar=420.0,
            luminosidade=1850,
        )
        self.assertFalse(hasattr(limpo, "chuva"))

        legado = DadosSensores(
            **{
                "estacao_id": "ATMOS-01",
                "temperatura": 25.4,
                "umidade": 62.0,
                "pressao": 1012.3,
                "qualidade_ar": 420.0,
                "luminosidade": 1850,
                "chuva": True,
            }
        )
        self.assertNotIn("chuva", legado.model_dump())

        with self.assertRaises(Exception):
            LocalizacaoCriar(nome="   ", latitude=-23.5, longitude=-46.6)
        with self.assertRaises(Exception):
            LocalizacaoCriar(nome="Inválida", latitude=-95.0, longitude=-46.6)
        with self.assertRaises(Exception):
            LocalizacaoCriar(nome="Inválida", latitude=-23.5, longitude=190.0)

    def test_04_leituras_atreladas_a_localizacao_definida_no_site(self):
        # 1. Leitura #1 chega ANTES de haver localização definida no site -> fica sem localização
        leitura_controller.receber_dados(
            DadosSensores(
                estacao_id="ATMOS-01",
                temperatura=22.0,
                umidade=68.0,
                pressao=1013.5,
                qualidade_ar=300.0,
                luminosidade=1100,
            )
        )
        atual_inicial = leitura_controller.dados_atuais("ATMOS-01")
        self.assertTrue(self.store.ddl_executado)
        self.assertIsNone(atual_inicial["localizacao"])
        self.assertIsNone(atual_inicial["localizacao_id"])

        # 2. Cadastra "UNIP" já definindo-a como localização ativa no site
        resp_unip = localizacao_controller.criar_localizacao(
            LocalizacaoCriar(
                nome="Campus UNIP Chácara Santo Antônio",
                latitude=-23.63110,
                longitude=-46.70950,
                definir_ativa=True,
            )
        )
        loc_unip = resp_unip["localizacao"]
        self.assertTrue(loc_unip["ativa"])
        self.assertEqual(
            localizacao_controller.obter_localizacao_ativa("ATMOS-01")["ativa"]["id"],
            loc_unip["id"],
        )

        # 3. Leitura #2 chega enquanto "UNIP" está definida no site -> fica atrelada a "UNIP"
        leitura_controller.receber_dados(
            DadosSensores(
                estacao_id="ATMOS-01",
                temperatura=25.8,
                umidade=60.0,
                pressao=1011.8,
                qualidade_ar=390.0,
                luminosidade=2200,
            )
        )
        atual_unip = leitura_controller.dados_atuais("ATMOS-01")
        self.assertEqual(atual_unip["localizacao"], "Campus UNIP Chácara Santo Antônio")
        self.assertAlmostEqual(atual_unip["latitude"], -23.63110)

        # 4. Cadastra "SOBEI" sem ativar, depois altera a localização definida no site para "SOBEI"
        resp_sobei = localizacao_controller.criar_localizacao(
            LocalizacaoCriar(
                nome="SOBEI Interlagos",
                latitude=-23.70120,
                longitude=-46.69840,
                definir_ativa=False,
            )
        )
        loc_sobei = resp_sobei["localizacao"]
        self.assertFalse(loc_sobei["ativa"])

        localizacao_controller.definir_localizacao_ativa(
            LocalizacaoAtivaDefinir(localizacao_id=loc_sobei["id"])
        )

        # 5. Leitura #3 chega enquanto "SOBEI" está definida no site -> fica atrelada a "SOBEI",
        # preservando Leitura #2 em "UNIP" e Leitura #1 sem localização!
        leitura_controller.receber_dados(
            DadosSensores(
                estacao_id="ATMOS-01",
                temperatura=27.3,
                umidade=55.0,
                pressao=1010.9,
                qualidade_ar=410.0,
                luminosidade=2600,
            )
        )

        hist = leitura_controller.historico("ATMOS-01", 100, None)
        self.assertEqual(len(hist), 3)
        self.assertIsNone(hist[0]["localizacao"])  # Leitura #1
        self.assertEqual(hist[1]["localizacao"], "Campus UNIP Chácara Santo Antônio")  # Leitura #2
        self.assertEqual(hist[2]["localizacao"], "SOBEI Interlagos")  # Leitura #3

        # Filtro por localização específica
        hist_unip = leitura_controller.historico("ATMOS-01", 100, loc_unip["id"])
        self.assertEqual(len(hist_unip), 1)
        self.assertEqual(hist_unip[0]["temperatura"], 25.8)

        # Contagem de leituras por localização na listagem
        lista = localizacao_controller.listar_localizacoes("ATMOS-01")
        mapa_contagem = {item["nome"]: item["total_leituras"] for item in lista}
        self.assertEqual(mapa_contagem["Campus UNIP Chácara Santo Antônio"], 1)
        self.assertEqual(mapa_contagem["SOBEI Interlagos"], 1)

        # Exclusão desatrela sem apagar a leitura histórica (ON DELETE SET NULL)
        localizacao_controller.remover_localizacao(loc_unip["id"])
        hist_pos_del = leitura_controller.historico("ATMOS-01", 100, None)
        self.assertEqual(len(hist_pos_del), 3)
        self.assertIsNone(hist_pos_del[1]["localizacao"])
        self.assertEqual(hist_pos_del[2]["localizacao"], "SOBEI Interlagos")

    def test_05_contrato_firmware_esp32_sem_chuva(self):
        sys.path.insert(0, str(FIRMWARE_DIR))
        import payload as fw_payload
        import sensors as fw_sensors

        sim = fw_sensors.SimulatedSensors()
        for _ in range(25):
            amostra = sim.read()
            self.assertNotIn("chuva", amostra)
            montado = fw_payload.build_payload("ATMOS-SIM-01", amostra)
            self.assertNotIn("chuva", montado)
            validado = DadosSensores(**json.loads(json.dumps(montado)))
            self.assertEqual(validado.estacao_id, "ATMOS-SIM-01")


if __name__ == "__main__":
    unittest.main()
