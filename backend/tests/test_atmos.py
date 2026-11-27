"""Suíte de testes automatizados do ATMOS (Localizações Fixas, Contratos e Front-End)."""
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
from app.models.localizacao import LOCALIZACOES_FIXAS, LocalizacaoAtivaDefinir
from app.controllers import leitura_controller, localizacao_controller


class FakePostgresStore:
    """Simula as tabelas PostgreSQL com as 2 localizações predefinidas."""

    def __init__(self):
        self.ddl_executado = False
        self.leituras = []
        self.localizacoes = {}
        self.ativa_por_estacao = {}
        self._leitura_seq = 0
        self._relogio = datetime(2026, 11, 27, 15, 0, tzinfo=timezone(timedelta(hours=-3)))

    def _proximo_horario(self) -> datetime:
        self._relogio += timedelta(seconds=10)
        return self._relogio

    def execute(self, sql: str, params=()):
        q = " ".join(sql.split())

        if any(
            trecho in q
            for trecho in (
                "CREATE TABLE IF NOT EXISTS localizacoes",
                "CREATE TABLE IF NOT EXISTS estacao_localizacao_ativa",
                "ALTER TABLE leituras DROP COLUMN IF EXISTS chuva",
                "ALTER TABLE leituras ADD COLUMN IF NOT EXISTS localizacao_id",
                "CREATE INDEX IF NOT EXISTS idx_leituras_localizacao_id",
            )
        ):
            self.ddl_executado = True
            return _FakeCursor(None)

        if q.startswith("INSERT INTO localizacoes (id, nome, latitude, longitude)"):
            loc_id, nome, lat, lon = params
            self.localizacoes[loc_id] = {
                "id": int(loc_id),
                "nome": nome,
                "latitude": float(lat),
                "longitude": float(lon),
                "criado_em": datetime.now(timezone.utc),
            }
            return _FakeCursor(None)

        if q.startswith("DELETE FROM localizacoes WHERE id NOT IN"):
            self.localizacoes = {k: v for k, v in self.localizacoes.items() if k in (1, 2)}
            return _FakeCursor(None)

        if q.startswith("INSERT INTO estacao_localizacao_ativa") and "COALESCE(estacao_localizacao_ativa.localizacao_id" in q:
            estacao_id, loc_padrao = params
            if not self.ativa_por_estacao.get(estacao_id):
                self.ativa_por_estacao[estacao_id] = int(loc_padrao)
            return _FakeCursor(None)

        if q.startswith("INSERT INTO estacao_localizacao_ativa"):
            estacao_id, loc_id = params
            self.ativa_por_estacao[estacao_id] = int(loc_id)
            return _FakeCursor(None)

        if q.startswith("INSERT INTO leituras"):
            estacao_id, temp, umid, pressao, ar, lum, estacao_lookup = params
            loc_id = self.ativa_por_estacao.get(estacao_lookup) or 1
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

        if "FROM localizacoes WHERE id = %s" in q and q.startswith("SELECT"):
            (loc_id,) = params
            return _FakeCursor(self.localizacoes.get(int(loc_id)))

        if "FROM localizacoes loc LEFT JOIN estacao_localizacao_ativa ela" in q:
            id_padrao, estacao_contagem, estacao_ativa = params
            id_ativa = self.ativa_por_estacao.get(estacao_ativa) or int(id_padrao)
            saida = []
            for loc_id in sorted(self.localizacoes.keys()):
                loc = self.localizacoes[loc_id]
                total = sum(
                    1
                    for lt in self.leituras
                    if lt["estacao_id"] == estacao_contagem and lt["localizacao_id"] == loc_id
                )
                saida.append({**loc, "ativa": loc_id == id_ativa, "total_leituras": total})
            return _FakeCursor(saida)

        if "FROM estacao_localizacao_ativa ela JOIN localizacoes loc" in q:
            (estacao_id,) = params
            id_ativa = self.ativa_por_estacao.get(estacao_id)
            loc = self.localizacoes.get(id_ativa) if id_ativa else None
            if not loc:
                return _FakeCursor(None)
            return _FakeCursor({**loc, "estacao_id": estacao_id, "atualizado_em": datetime.now(timezone.utc)})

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
                loc = self.localizacoes.get(lt["localizacao_id"])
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

    def test_01_sem_sensor_chuva_e_sem_formulario_cadastro(self):
        self.assertNotIn("chuva", DadosSensores.model_fields)
        html = (REPO_ROOT / "frontend" / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("formCadastroLocalizacao", html)
        self.assertNotIn("inputNomeLocalizacao", html)
        self.assertNotIn("Sensor de chuva", html)
        self.assertIn("Casa do Davi - Campo Limpo", html)
        self.assertIn("Casa do José - Interlagos", html)

    def test_02_rotas_somente_selecao_sem_post_ou_delete_localizacoes(self):
        schema = app.openapi()
        paths = schema["paths"]
        self.assertIn("/api/localizacoes", paths)
        self.assertEqual(set(paths["/api/localizacoes"].keys()), {"get"})
        self.assertIn("/api/localizacoes/ativa", paths)
        self.assertEqual(set(paths["/api/localizacoes/ativa"].keys()), {"get", "put"})
        self.assertNotIn("/api/localizacoes/{localizacao_id}", paths)

    def test_03_coordenadas_exatas_davi_e_jose_e_bloqueio_id_invalido(self):
        self.assertEqual(len(LOCALIZACOES_FIXAS), 2)
        davi, jose = LOCALIZACOES_FIXAS
        self.assertEqual(davi["nome"], "Casa do Davi - Campo Limpo")
        self.assertAlmostEqual(davi["latitude"], -23.640000, places=6)
        self.assertAlmostEqual(davi["longitude"], -46.770444, places=6)

        self.assertEqual(jose["nome"], "Casa do José - Interlagos")
        self.assertAlmostEqual(jose["latitude"], -23.662900, places=6)
        self.assertAlmostEqual(jose["longitude"], -46.684200, places=6)

        with self.assertRaises(Exception):
            LocalizacaoAtivaDefinir(localizacao_id=3)

    def test_04_selecao_entre_davi_e_jose_atrelando_leituras(self):
        locais = localizacao_controller.listar_localizacoes("ATMOS-01")
        self.assertEqual(len(locais), 2)
        self.assertTrue(locais[0]["ativa"])
        self.assertEqual(locais[0]["nome"], "Casa do Davi - Campo Limpo")

        # 1. Leitura enviada com Casa do Davi selecionada (padrão inicial)
        leitura_controller.receber_dados(
            DadosSensores(
                estacao_id="ATMOS-01",
                temperatura=24.5,
                umidade=64.0,
                pressao=1012.4,
                qualidade_ar=350.0,
                luminosidade=1900,
            )
        )
        atual_1 = leitura_controller.dados_atuais("ATMOS-01")
        self.assertEqual(atual_1["localizacao"], "Casa do Davi - Campo Limpo")
        self.assertAlmostEqual(atual_1["latitude"], -23.640000, places=5)
        self.assertAlmostEqual(atual_1["longitude"], -46.770444, places=5)

        # 2. Seleciona Casa do José - Interlagos no site
        resp_troca = localizacao_controller.definir_localizacao_ativa(
            LocalizacaoAtivaDefinir(localizacao_id=2)
        )
        self.assertEqual(resp_troca["ativa"]["nome"], "Casa do José - Interlagos")

        # 3. Nova leitura enviada agora fica atrelada à Casa do José - Interlagos
        leitura_controller.receber_dados(
            DadosSensores(
                estacao_id="ATMOS-01",
                temperatura=26.9,
                umidade=58.0,
                pressao=1011.2,
                qualidade_ar=410.0,
                luminosidade=2450,
            )
        )

        hist = leitura_controller.historico("ATMOS-01", 100, None)
        self.assertEqual(len(hist), 2)
        self.assertEqual(hist[0]["localizacao"], "Casa do Davi - Campo Limpo")
        self.assertEqual(hist[1]["localizacao"], "Casa do José - Interlagos")
        self.assertAlmostEqual(hist[1]["latitude"], -23.662900, places=5)
        self.assertAlmostEqual(hist[1]["longitude"], -46.684200, places=5)

    def test_05_contrato_firmware_esp32_sem_chuva(self):
        sys.path.insert(0, str(FIRMWARE_DIR))
        import payload as fw_payload
        import sensors as fw_sensors

        sim = fw_sensors.SimulatedSensors()
        for _ in range(20):
            amostra = sim.read()
            self.assertNotIn("chuva", amostra)
            montado = fw_payload.build_payload("ATMOS-SIM-01", amostra)
            validado = DadosSensores(**json.loads(json.dumps(montado)))
            self.assertEqual(validado.estacao_id, "ATMOS-SIM-01")

    def test_06_conversao_adc_bruto_para_iqa(self):
        leitura_controller.receber_dados(
            DadosSensores(
                estacao_id="ATMOS-01",
                temperatura=23.2,
                umidade=77.0,
                pressao=923.89,
                qualidade_ar=2126.0,
                luminosidade=166,
            )
        )
        atual = leitura_controller.dados_atuais("ATMOS-01")
        self.assertLess(atual["qualidadeAr"], 100.0)
        self.assertAlmostEqual(atual["qualidadeAr"], 62.3, places=1)

    def test_07_conversao_adc_ldr_para_lux_sem_dupla_conversao(self):
        # 1. Payload legado (sem lux_convertido): backend converte ADC 1600 -> ~281 lux
        leitura_controller.receber_dados(
            DadosSensores(
                estacao_id="ATMOS-01",
                temperatura=23.0,
                umidade=70.0,
                pressao=924.0,
                qualidade_ar=50.0,
                luminosidade=1600,
            )
        )
        atual_adc = leitura_controller.dados_atuais("ATMOS-01")
        self.assertEqual(atual_adc["luminosidade"], 281)

        # 2. Payload novo (lux_convertido=True): backend preserva 281 lux sem converter duas vezes
        leitura_controller.receber_dados(
            DadosSensores(
                estacao_id="ATMOS-01",
                temperatura=23.1,
                umidade=70.0,
                pressao=924.0,
                qualidade_ar=50.0,
                luminosidade=281,
                lux_convertido=True,
            )
        )
        atual_lux = leitura_controller.dados_atuais("ATMOS-01")
        self.assertEqual(atual_lux["luminosidade"], 281)


if __name__ == "__main__":
    unittest.main()
