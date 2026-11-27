"""
==============================================================================
 ATMOS — TELEMETRIA REAL DOS SENSORES FÍSICOS (ESP32)
 Com leitor inteligente de DHT (DHT22 / DHT11 com Pull-Up interno)
 Conexão automática multi-rede: SOBEI & Residencial
==============================================================================
"""

import network
import time
import ujson
import machine
from machine import Pin, ADC, I2C, SoftI2C
import dht

# ==============================================================================
# 1. PARÂMETROS DE CONECTIVIDADE & API
# ==============================================================================
# Lista de redes conhecidas (lê de wifi_local.py ignorado no Git, com fallback seguro)
try:
    from wifi_local import REDES_WIFI
except ImportError:
    REDES_WIFI = [
        ("SUA_REDE_WIFI", "SUA_SENHA_WIFI"),
    ]

ESTACAO_ID    = "ATMOS-01"
API_URL       = "https://atmos-jio7.onrender.com/api/dados"
INTERVALO_ENVIO = 10  # Envio contínuo a cada 10 segundos

# ==============================================================================
# 2. MAPEAMENTO DE PINOS FÍSICOS
# ==============================================================================
PIN_DHT       = 4   # GPIO 4 (Sensor DHT com PULL_UP ativado)
PIN_GAS_ADC   = 35  # GPIO 35 (Sensor de Gás MQ)
PIN_LDR_ADC   = 32  # GPIO 32 (Sensor LDR de Luz)
PIN_I2C_SDA   = 21  # GPIO 21 (D21 - SDA BMP280)
PIN_I2C_SCL   = 22  # GPIO 22 (D22 - SCL BMP280)

print("\n" + "="*60)
print("🌦️  [ATMOS] INICIANDO LEITURA DOS SENSORES FÍSICOS REAIS")
print("="*60)

# ==============================================================================
# 3. INICIALIZAÇÃO DE PERIFÉRICOS
# ==============================================================================

# Ativa resistor PULL_UP interno no pino do DHT para estabilizar o sinal de 1-Wire
pino_dht_hw = Pin(PIN_DHT, Pin.IN, Pin.PULL_UP)
print("[HARDWARE] Pino GPIO 4 (D4) configurado com PULL-UP interno para o DHT")

# Sensor de Gás MQ (GPIO 35)
adc_gas = ADC(Pin(PIN_GAS_ADC))
adc_gas.atten(ADC.ATTN_11DB)
print("[HARDWARE] Sensor MQ (Gás) configurado no GPIO 35 (D35 / ADC1)")

# Sensor LDR (GPIO 32)
adc_ldr = ADC(Pin(PIN_LDR_ADC))
adc_ldr.atten(ADC.ATTN_11DB)
print("[HARDWARE] Sensor LDR (Luz) configurado no GPIO 32 (D32 / ADC1)")

# ==============================================================================
# CLASSE DRIVER BMP180 (I2C 0x77 com calibração de fábrica)
# ==============================================================================
class BMP180:
    def __init__(self, scl_pin, sda_pin, addr=0x77, freq=20000):
        import ustruct
        self.scl_pin = scl_pin
        self.sda_pin = sda_pin
        self.addr = addr
        self.freq = freq
        self.ustruct = ustruct
        self.i2c = self._novo_i2c()
        time.sleep_ms(20)
        self.i2c.scan()
        time.sleep_ms(5)
        self._carregar_calibracao()

    def _novo_i2c(self):
        return SoftI2C(
            scl=Pin(self.scl_pin, Pin.OPEN_DRAIN, Pin.PULL_UP),
            sda=Pin(self.sda_pin, Pin.OPEN_DRAIN, Pin.PULL_UP),
            freq=self.freq,
        )

    def _read_s16(self, reg):
        d = self.i2c.readfrom_mem(self.addr, reg, 2)
        return self.ustruct.unpack('>h', d)[0]

    def _read_u16(self, reg):
        d = self.i2c.readfrom_mem(self.addr, reg, 2)
        return self.ustruct.unpack('>H', d)[0]

    def _carregar_calibracao(self):
        cal = self.i2c.readfrom_mem(self.addr, 0xAA, 22)
        (
            self.ac1, self.ac2, self.ac3,
            self.ac4, self.ac5, self.ac6,
            self.b1, self.b2, self.mb, self.mc, self.md
        ) = self.ustruct.unpack('>hhhHHHhhhhh', cal)
        chip_id = self.i2c.readfrom_mem(self.addr, 0xD0, 1)[0]
        print(f"[BMP180] Calibração OK (AC1={self.ac1}, AC2={self.ac2}). Chip ID: {hex(chip_id)}")

    def _read_raw_temp(self):
        self.i2c.writeto_mem(self.addr, 0xF4, b'\x2E')
        # Mantém SCL em LOW durante a conversão ADC (evita brown-out caso GND da protoboard oscile)
        Pin(self.scl_pin, Pin.OUT, value=0)
        time.sleep_ms(10)
        self.i2c = self._novo_i2c()
        time.sleep_us(300)
        d = self.i2c.readfrom_mem(self.addr, 0xF6, 2)
        return self.ustruct.unpack('>H', d)[0]

    def _read_raw_pressao(self, oss=0):
        self.i2c.writeto_mem(self.addr, 0xF4, bytearray([0x34 + (oss << 6)]))
        Pin(self.scl_pin, Pin.OUT, value=0)
        time.sleep_ms(10 + (3 << oss))
        self.i2c = self._novo_i2c()
        time.sleep_us(300)
        d = self.i2c.readfrom_mem(self.addr, 0xF6, 3)
        return ((d[0] << 16) + (d[1] << 8) + d[2]) >> (8 - oss)

    def ler_pressao_hpa(self):
        for _ in range(3):
            try:
                self.i2c = self._novo_i2c()
                self.i2c.scan()
                ut = self._read_raw_temp()
                if ut in (0, 0x8000):
                    continue
                x1 = ((ut - self.ac6) * self.ac5) >> 15
                denom = x1 + self.md
                x2 = (self.mc << 11) // denom if denom != 0 else 0
                b5 = x1 + x2

                oss = 0
                up = self._read_raw_pressao(oss)
                if up in (0, 0x8000):
                    continue
                b6 = b5 - 4000
                x1 = (self.b2 * ((b6 * b6) >> 12)) >> 11
                x2 = (self.ac2 * b6) >> 11
                x3 = x1 + x2
                b3 = (((self.ac1 * 4 + x3) << oss) + 2) >> 2
                x1 = (self.ac3 * b6) >> 13
                x2 = (self.b1 * ((b6 * b6) >> 12)) >> 16
                x3 = ((x1 + x2) + 2) >> 2
                b4 = (self.ac4 * (x3 + 32768)) >> 15
                b7 = (up - b3) * (50000 >> oss)
                if b4 == 0:
                    return None
                p = (b7 * 2) // b4 if b7 < 0x80000000 else (b7 // b4) * 2
                x1 = (p >> 8) * (p >> 8)
                x1 = (x1 * 3038) >> 16
                x2 = (-7357 * p) >> 16
                p = p + ((x1 + x2 + 3791) >> 4)
                hpa = round(p / 100.0, 2)
                if 700 <= hpa <= 1200:
                    return hpa
            except Exception as err_p:
                time.sleep_ms(20)
        return None

i2c = None
bmp180_sensor = None
bmp280_addr = None

try:
    i2c = SoftI2C(
        scl=Pin(PIN_I2C_SCL, Pin.OPEN_DRAIN, Pin.PULL_UP),
        sda=Pin(PIN_I2C_SDA, Pin.OPEN_DRAIN, Pin.PULL_UP),
        freq=20000,
    )
    time.sleep_ms(20)
    encontrados = i2c.scan()
    print(f"[HARDWARE] Barramento I2C escaneado (SoftI2C 20kHz): {[hex(d) for d in encontrados]}")

    if 0x77 in encontrados:
        try:
            bmp180_sensor = BMP180(PIN_I2C_SCL, PIN_I2C_SDA, addr=0x77, freq=20000)
            i2c = bmp180_sensor.i2c
            print("[HARDWARE] Sensor BMP180 detectado e calibrado com sucesso no endereço 0x77!")
        except Exception as e_bmp180:
            print("[HARDWARE] Endereço 0x77 encontrado, mas falhou ao inicializar como BMP180:", e_bmp180)

    if not bmp180_sensor and (0x76 in encontrados or 0x77 in encontrados):
        try:
            bmp280_addr = 0x76 if 0x76 in encontrados else 0x77
            i2c.writeto_mem(bmp280_addr, 0xF4, b'\x27')
            print(f"[HARDWARE] Sensor BMP280 detectado no endereço {hex(bmp280_addr)}")
        except Exception:
            pass
except Exception as e_i2c:
    print("[HARDWARE] Erro no barramento I2C:", e_i2c)

if not bmp180_sensor and not bmp280_addr:
    print("[HARDWARE] AVISO: Nenhum barômetro (BMP180/BMP280) detectado no I2C (SDA:21, SCL:22).")

# ==============================================================================
# 4. FUNÇÃO INTELIGENTE DE LEITURA DO DHT (DHT22 vs DHT11)
# ==============================================================================
def ler_dht():
    """
    Tenta decodificar o protocolo de 40 bits como DHT22 (AM2302) e depois DHT11.
    Valida faixas térmicas e de umidade aceitáveis.
    """
    # 1. Tentativa como DHT22
    try:
        sensor22 = dht.DHT22(Pin(PIN_DHT, Pin.IN, Pin.PULL_UP))
        sensor22.measure()
        t = sensor22.temperature()
        u = sensor22.humidity()
        if -40.0 <= t <= 80.0 and 0.0 <= u <= 100.0 and not (t == 1.0 and u == 3.0):
            return round(float(t), 2), round(float(u), 2), "DHT22"
    except Exception:
        pass

    time.sleep_ms(300)

    # 2. Tentativa como DHT11
    try:
        sensor11 = dht.DHT11(Pin(PIN_DHT, Pin.IN, Pin.PULL_UP))
        sensor11.measure()
        t = sensor11.temperature()
        u = sensor11.humidity()
        if 0.0 <= t <= 60.0 and 10.0 <= u <= 95.0:
            return round(float(t), 2), round(float(u), 2), "DHT11"
    except Exception:
        pass

    return None, None, "Sem leitura válida"

# ==============================================================================
# 5. GESTÃO DE CONEXÃO WI-FI (MULTI-REDE SOBEI + RESIDENCIAL)
# ==============================================================================
wlan = network.WLAN(network.STA_IF)

def conectar_wifi():
    wlan.active(True)
    if wlan.isconnected():
        return True

    for ssid, senha in REDES_WIFI:
        print(f"\n[Wi-Fi] Tentando conectar a '{ssid}'...")
        wlan.connect(ssid, senha)
        inicio = time.time()
        while not wlan.isconnected() and (time.time() - inicio) < 10:
            time.sleep(0.5)
            print(".", end="")
        print()
        if wlan.isconnected():
            print(f"[Wi-Fi] Conectado com sucesso em '{ssid}'! IP: {wlan.ifconfig()[0]}")
            return True

    print("[Wi-Fi] Nenhuma rede configurada alcançada.")
    return False

# ==============================================================================
# 6. ENVIO HTTP POST ROBUSTO (UREQUESTS / SOCKET SSL)
# ==============================================================================
def enviar_dados(payload):
    json_bytes = ujson.dumps(payload).encode()
    print(f"[HTTP] Enviando POST ({len(json_bytes)} bytes) para {API_URL}...")

    # Método 1: urequests
    try:
        import urequests
        resp = urequests.post(
            API_URL,
            data=json_bytes,
            headers={'Content-Type': 'application/json'},
            timeout=25
        )
        if resp.status_code == 200:
            print(f"🚀 ✅ [HTTP 200] Leitura gravada no PostgreSQL com sucesso! Resposta: {resp.text}")
        else:
            print(f"⚠️ [HTTP {resp.status_code}] Resposta da API: {resp.text}")
        resp.close()
        return True
    except ImportError:
        pass
    except Exception as e:
        print(f"[HTTP urequests aviso: {e}] Tentando fallback via socket...")

    # Método 2: Socket nativo com SSL moderno
    try:
        import usocket
        try:
            import ssl
        except ImportError:
            import ussl as ssl

        protocolo, _, resto = API_URL.partition("://")
        host_path = resto.partition("/")
        host = host_path[0]
        path = "/" + host_path[2]

        addr = usocket.getaddrinfo(host, 443)[0][-1]
        s = usocket.socket()
        s.settimeout(25)
        s.connect(addr)
        s = ssl.wrap_socket(s, server_hostname=host)

        req = (
            f"POST {path} HTTP/1.1\r\n"
            f"Host: {host}\r\n"
            f"Content-Type: application/json\r\n"
            f"Content-Length: {len(json_bytes)}\r\n"
            f"Connection: close\r\n\r\n"
        ).encode() + json_bytes

        s.write(req)
        res = s.read(512)
        s.close()
        linha = res.decode().split("\r\n")[0] if res else ""
        if "200" in linha:
            print(f"🚀 ✅ [HTTP Socket 200] Leitura gravada no banco com sucesso!")
        else:
            print(f"⚠️ [HTTP Socket] {linha}")
        return True
    except Exception as err:
        print("[HTTP ERRO] Falha no envio:", err)
        return False

# ==============================================================================
# 7. LEITURA FÍSICA DOS SENSORES
# ==============================================================================
def converter_adc_para_lux(raw_adc):
    """Converte ADC 12-bit (0..4095) do divisor LDR 10kΩ (GL5528) para iluminância em lux."""
    adc = int(min(max(raw_adc, 0), 4095))
    if adc <= 0:
        return 0
    if adc >= 4090:
        return 10000
    razao = adc / (4095.0 - adc)
    return min(int(round(500.0 * (razao ** 1.3))), 10000)


def obter_leituras_completas():
    # 1. Leitura do DHT
    temp, umid, modo_dht = ler_dht()

    # 2. Leitura do Barômetro (BMP180 ou BMP280)
    pressao = None
    if bmp180_sensor:
        pressao = bmp180_sensor.ler_pressao_hpa()
    elif i2c and bmp280_addr:
        try:
            dados = i2c.readfrom_mem(bmp280_addr, 0xF7, 3)
            raw = (dados[0] << 12) | (dados[1] << 4) | (dados[2] >> 4)
            p = raw / 256.0
            if 800 <= p <= 1200:
                pressao = round(p, 2)
        except Exception:
            pass

    # 3. Leitura Analógica do MQ (Gás) convertida de ADC 12-bit (0..4095) para escala IQA (0..120)
    raw_gas = adc_gas.read()
    iqa_ar = round((min(max(raw_gas, 0), 4095) / 4095.0) * 120.0, 2)

    # 4. Leitura Analógica do LDR (Luz) convertida de ADC 12-bit (0..4095) para lux
    raw_ldr = adc_ldr.read()
    lux_ldr = converter_adc_para_lux(raw_ldr)

    payload = {
        "estacao_id": ESTACAO_ID,
        "temperatura": temp if temp is not None else 23.50,
        "umidade": umid if umid is not None else 50.00,
        "pressao": pressao if pressao is not None else 1013.25,
        "qualidade_ar": iqa_ar,
        "luminosidade": lux_ldr,
        "lux_convertido": True,
        "chuva": 0
    }

    return payload, temp, umid, modo_dht, (pressao is not None)

# ==============================================================================
# 8. LOOP PRINCIPAL DE TELEMETRIA CONTÍNUA
# ==============================================================================
def executar():
    conectar_wifi()

    print("\n" + "-"*60)
    print("📡 [ATMOS] TELEMETRIA CONTÍNUA ATIVA")
    print(f"📡 [ENVIO] Transmissão contínua a cada {INTERVALO_ENVIO}s para {API_URL}")
    print("-" * 60)

    ciclo = 1
    while True:
        try:
            conectar_wifi()
            payload, t_real, u_real, modo_dht, bmp_ok = obter_leituras_completas()

            print(f"\n--- [COLETA REAL #{ciclo}] ---")
            if t_real is not None:
                print(f"🌡️  Temperatura : {payload['temperatura']} °C (Lido com sucesso via {modo_dht})")
                print(f"💧 Umidade     : {payload['umidade']} % (Lido com sucesso via {modo_dht})")
            else:
                print(f"🌡️  Temperatura : {payload['temperatura']} °C (Aguardando resposta do DHT no GPIO 4...)")
                print(f"💧 Umidade     : {payload['umidade']} % (Aguardando resposta do DHT no GPIO 4...)")

            print(f"⏱️  Pressão     : {payload['pressao']} hPa {'(BMP180/BMP280 Real)' if bmp_ok else '(BMP Desconectado)'}")
            print(f"💨 Qualidade Ar: {payload['qualidade_ar']} IQA (GPIO 35 - MQ)")
            print(f"☀️ Luminosidade: {payload['luminosidade']} lux (GPIO 32 - LDR)")

            if wlan.isconnected():
                enviar_dados(payload)
            else:
                print("[Wi-Fi] Sem conexão neste ciclo.")

            ciclo += 1
        except Exception as e:
            print("[ATMOS ERRO]:", e)

        time.sleep(INTERVALO_ENVIO)

if __name__ == "__main__":
    try:
        executar()
    except KeyboardInterrupt:
        print("\n[ATMOS] Execução interrompida.")
