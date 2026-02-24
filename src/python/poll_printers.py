#!/usr/bin/env python3
"""
Printer Status Poller — StarFighter Studio Dashboard
Supports:
  - Bambu Lab (X1C, P1S, A1, etc.)  → MQTT over port 8883
  - Creality (K1, K1C, Sonic Pad)   → Moonraker HTTP port 7125
  - Elegoo Neptune 4 series         → Moonraker HTTP port 7125
  - Elegoo Centauri Carbon          → SDCP WebSocket port 3030
  - Generic Moonraker/Klipper       → HTTP port 7125
  - OctoPrint                       → HTTP /api/printer with API key

Reads printer list from stdin as JSON, writes results to stdout as JSON.
Usage: echo '<json>' | python poll_printers.py
"""

import json, sys, time, threading, socket

TIMEOUT = 5  # seconds per request


# ── Helpers ───────────────────────────────────────────────────────────────────

def safe_get(url, headers=None, timeout=TIMEOUT):
    """Simple HTTP GET without requests library dependency."""
    try:
        import urllib.request
        req = urllib.request.Request(url, headers=headers or {})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode('utf-8'))
    except Exception as e:
        return None


def is_reachable(host, port, timeout=2):
    """Quick TCP ping to check if host:port is open."""
    try:
        s = socket.create_connection((host, int(port)), timeout=timeout)
        s.close()
        return True
    except Exception:
        return False


# ── Moonraker (Creality / Elegoo Neptune / Generic Klipper) ───────────────────

def poll_moonraker(printer):
    """
    Polls Moonraker REST API at http://IP:7125
    Returns normalised status dict.
    """
    ip   = printer.get('ip', '').strip()
    port = int(printer.get('port') or 7125)
    base = f"http://{ip}:{port}"

    result = {
        'id':       printer['id'],
        'protocol': 'moonraker',
        'online':   False,
        'error':    None,
    }

    if not ip:
        result['error'] = 'No IP configured'
        return result

    if not is_reachable(ip, port):
        result['error'] = 'Unreachable'
        return result

    # Printer info (Klipper state)
    info = safe_get(f"{base}/printer/info")
    if not info:
        result['error'] = 'No response from Moonraker'
        return result

    result['online'] = True
    klipper_state = info.get('result', {}).get('state', 'unknown')
    result['klipper_state'] = klipper_state

    # Query key objects: print_stats, extruder, heater_bed, virtual_sdcard
    query_url = (
        f"{base}/printer/objects/query"
        f"?print_stats&extruder&heater_bed&virtual_sdcard&display_status"
    )
    obj = safe_get(query_url)
    if obj:
        status = obj.get('result', {}).get('status', {})

        ps   = status.get('print_stats', {})
        ext  = status.get('extruder', {})
        bed  = status.get('heater_bed', {})
        vsd  = status.get('virtual_sdcard', {})
        disp = status.get('display_status', {})

        state_map = {
            'printing':  'printing',
            'paused':    'paused',
            'complete':  'complete',
            'standby':   'idle',
            'error':     'error',
            'cancelled': 'cancelled',
        }
        raw_state = ps.get('state', 'standby')
        result['status']      = state_map.get(raw_state, raw_state)
        result['job']         = ps.get('filename', '')
        result['progress']    = round(vsd.get('progress', 0) * 100, 1)
        result['layer']       = ps.get('current_layer', None)
        result['total_layers']= ps.get('total_layer_count', None)
        result['print_time']  = round(ps.get('print_duration', 0))
        result['nozzle_temp'] = round(ext.get('temperature', 0), 1)
        result['nozzle_target']= round(ext.get('target', 0), 1)
        result['bed_temp']    = round(bed.get('temperature', 0), 1)
        result['bed_target']  = round(bed.get('target', 0), 1)
        result['message']     = disp.get('message', '')

        # ETA from print_duration + expected
        total = ps.get('print_duration', 0)
        expected = ps.get('total_print_duration', 0)
        if expected and expected > total:
            result['eta_seconds'] = round(expected - total)
        else:
            result['eta_seconds'] = None

    return result


# ── Elegoo SDCP (Centauri Carbon) ─────────────────────────────────────────────

def poll_elegoo_sdcp(printer):
    """
    Elegoo Centauri Carbon uses SDCP protocol over WebSocket port 3030.
    We send a status request and wait for the response.
    """
    ip   = printer.get('ip', '').strip()
    port = int(printer.get('port') or 3030)

    result = {
        'id':       printer['id'],
        'protocol': 'sdcp',
        'online':   False,
        'error':    None,
    }

    if not ip:
        result['error'] = 'No IP configured'
        return result

    try:
        import websocket  # websocket-client
    except ImportError:
        result['error'] = 'Missing: pip install websocket-client'
        return result

    if not is_reachable(ip, port):
        result['error'] = 'Unreachable'
        return result

    received = {}
    done = threading.Event()

    def on_message(ws, message):
        try:
            data = json.loads(message)
            # SDCP wraps in {"Topic":"...", "Data":{...}}
            topic = data.get('Topic', '')
            if 'Status' in topic or 'status' in topic:
                received.update(data.get('Data', data))
                done.set()
                ws.close()
        except Exception:
            pass

    def on_error(ws, err):
        result['error'] = str(err)
        done.set()

    def on_open(ws):
        # Request current status
        req = json.dumps({
            "Id": "StarFighterDash",
            "Data": {"Cmd": 0, "Data": {}, "From": 0, "MainboardID": "", "TimeStamp": int(time.time()), "Topic": "sdcp/request/status"}
        })
        ws.send(req)

    try:
        ws = websocket.WebSocketApp(
            f"ws://{ip}:{port}",
            on_message=on_message,
            on_error=on_error,
            on_open=on_open,
        )
        t = threading.Thread(target=ws.run_forever, kwargs={'ping_timeout': 3})
        t.daemon = True
        t.start()
        done.wait(timeout=TIMEOUT)
    except Exception as e:
        result['error'] = str(e)
        return result

    if not received:
        if not result.get('error'):
            result['error'] = 'No status response'
        return result

    result['online'] = True

    # Parse SDCP status fields
    attr = received.get('Attributes', received)
    status_code = attr.get('CurrentStatus', [0])
    if isinstance(status_code, list):
        status_code = status_code[0] if status_code else 0

    sdcp_status_map = {
        0: 'idle', 1: 'printing', 2: 'paused',
        3: 'error', 4: 'complete', 5: 'calibrating',
    }
    result['status']       = sdcp_status_map.get(status_code, 'idle')
    result['job']          = attr.get('CurrentTaskName', '')
    result['progress']     = round(attr.get('PrintInfo', {}).get('Progress', 0), 1) if isinstance(attr.get('PrintInfo'), dict) else 0
    result['layer']        = attr.get('PrintInfo', {}).get('CurrentLayer', None) if isinstance(attr.get('PrintInfo'), dict) else None
    result['total_layers'] = attr.get('PrintInfo', {}).get('TotalLayer', None) if isinstance(attr.get('PrintInfo'), dict) else None
    result['nozzle_temp']  = round(attr.get('TempOfNozzle', 0), 1)
    result['nozzle_target']= round(attr.get('TempTargetNozzle', 0), 1)
    result['bed_temp']     = round(attr.get('TempOfHeatbed', 0), 1)
    result['bed_target']   = round(attr.get('TempTargetHeatbed', 0), 1)

    eta_s = attr.get('PrintInfo', {}).get('RemainTime', None) if isinstance(attr.get('PrintInfo'), dict) else None
    result['eta_seconds']  = eta_s

    return result


# ── Bambu Lab MQTT ────────────────────────────────────────────────────────────

def poll_bambu(printer):
    """
    Bambu Lab printers expose an MQTT broker on port 8883 (TLS).
    Credentials: username=bblp, password=<LAN Access Code>
    Topic: device/<serial>/report
    We connect, subscribe, wait for a push, then disconnect.
    """
    ip     = printer.get('ip', '').strip()
    serial = printer.get('serial', '').strip()
    code   = printer.get('accessCode', '').strip()
    port   = int(printer.get('port') or 8883)

    result = {
        'id':       printer['id'],
        'protocol': 'bambu_mqtt',
        'online':   False,
        'error':    None,
    }

    if not ip:
        result['error'] = 'No IP configured'
        return result
    if not serial:
        result['error'] = 'Serial number required for Bambu'
        return result
    if not code:
        result['error'] = 'LAN Access Code required'
        return result

    try:
        import paho.mqtt.client as mqtt
        import ssl
    except ImportError:
        result['error'] = 'Missing: pip install paho-mqtt'
        return result

    if not is_reachable(ip, port):
        result['error'] = 'Unreachable'
        return result

    received = {}
    done = threading.Event()

    def on_connect(client, userdata, flags, rc):
        if rc == 0:
            client.subscribe(f"device/{serial}/report")
        else:
            result['error'] = f'MQTT connect failed (rc={rc})'
            done.set()

    def on_message(client, userdata, msg):
        try:
            data = json.loads(msg.payload.decode('utf-8'))
            received.update(data)
            done.set()
            client.disconnect()
        except Exception:
            pass

    client = mqtt.Client(client_id="StarFighterDash", clean_session=True)
    client.username_pw_set('bblp', code)

    # Bambu uses self-signed TLS — disable cert verification
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    client.tls_set_context(ctx)

    client.on_connect = on_connect
    client.on_message = on_message

    try:
        client.connect(ip, port, keepalive=10)
        client.loop_start()
        done.wait(timeout=TIMEOUT)
        client.loop_stop()
        client.disconnect()
    except Exception as e:
        result['error'] = str(e)
        return result

    if not received:
        if not result.get('error'):
            result['error'] = 'No MQTT message received'
        return result

    result['online'] = True

    # Parse Bambu print report
    pr = received.get('print', {})

    gcode_state = pr.get('gcode_state', 'IDLE')
    bambu_status_map = {
        'RUNNING': 'printing', 'PAUSE': 'paused',
        'FINISH': 'complete',  'FAILED': 'error',
        'IDLE':   'idle',      'PREPARE': 'preparing',
        'SLICING':'preparing', 'INIT': 'idle',
    }
    result['status']       = bambu_status_map.get(gcode_state, gcode_state.lower())
    result['job']          = pr.get('subtask_name', pr.get('gcode_file', ''))
    result['progress']     = round(pr.get('mc_percent', 0), 1)
    result['layer']        = pr.get('layer_num', None)
    result['total_layers'] = pr.get('total_layer_num', None)
    result['nozzle_temp']  = round(pr.get('nozzle_temper', 0), 1)
    result['nozzle_target']= round(pr.get('nozzle_target_temper', 0), 1)
    result['bed_temp']     = round(pr.get('bed_temper', 0), 1)
    result['bed_target']   = round(pr.get('bed_target_temper', 0), 1)

    remaining_min = pr.get('mc_remaining_time', None)
    result['eta_seconds']  = remaining_min * 60 if remaining_min is not None else None

    # AMS filament trays
    ams_data = pr.get('ams', {})
    if ams_data and isinstance(ams_data.get('ams'), list):
        trays = []
        for ams_unit in ams_data['ams']:
            for tray in ams_unit.get('tray', []):
                trays.append({
                    'slot': f"AMS {ams_unit.get('id','?')}-{tray.get('id','?')}",
                    'type': tray.get('tray_type', ''),
                    'color': '#' + tray.get('tray_color', 'FFFFFF')[:6],
                    'remain': tray.get('remain', -1),
                })
        result['ams_trays'] = trays

    # External spool (vt_tray)
    vt = pr.get('vt_tray', {})
    if vt:
        result['vt_tray'] = {
            'type': vt.get('tray_type', ''),
            'color': '#' + vt.get('tray_color', 'FFFFFF')[:6],
            'remain': vt.get('remain', -1),
        }

    return result


# ── OctoPrint ─────────────────────────────────────────────────────────────────

def poll_octoprint(printer):
    """OctoPrint REST API — requires API key."""
    ip     = printer.get('ip', '').strip()
    port   = int(printer.get('port') or 80)
    apikey = printer.get('apiKey', '').strip()

    result = {
        'id':       printer['id'],
        'protocol': 'octoprint',
        'online':   False,
        'error':    None,
    }

    if not ip:
        result['error'] = 'No IP configured'
        return result

    if not is_reachable(ip, port):
        result['error'] = 'Unreachable'
        return result

    headers = {}
    if apikey:
        headers['X-Api-Key'] = apikey

    base = f"http://{ip}:{port}"
    data = safe_get(f"{base}/api/printer", headers=headers)
    if not data:
        result['error'] = 'No response (check API key)'
        return result

    result['online'] = True

    state = data.get('state', {})
    flags = state.get('flags', {})
    if flags.get('printing'):
        result['status'] = 'printing'
    elif flags.get('paused'):
        result['status'] = 'paused'
    elif flags.get('error'):
        result['status'] = 'error'
    else:
        result['status'] = 'idle'

    temps = data.get('temperature', {})
    ext = temps.get('tool0', {})
    bed = temps.get('bed', {})
    result['nozzle_temp']   = round(ext.get('actual', 0), 1)
    result['nozzle_target'] = round(ext.get('target', 0) or 0, 1)
    result['bed_temp']      = round(bed.get('actual', 0), 1)
    result['bed_target']    = round(bed.get('target', 0) or 0, 1)

    # Job info
    job = safe_get(f"{base}/api/job", headers=headers)
    if job:
        ji = job.get('job', {})
        prog = job.get('progress', {})
        result['job']      = ji.get('file', {}).get('name', '')
        result['progress'] = round((prog.get('completion') or 0), 1)
        left = prog.get('printTimeLeft')
        result['eta_seconds'] = int(left) if left else None

    return result


# ── Dispatch ──────────────────────────────────────────────────────────────────

BRAND_PROTOCOL = {
    'bambu':    'bambu',
    'bambulab': 'bambu',
    'creality': 'moonraker',
    'elegoo':   'elegoo_auto',  # auto-detect Neptune vs Centauri
    'klipper':  'moonraker',
    'moonraker':'moonraker',
    'octoprint':'octoprint',
    'generic':  'moonraker',
}

def detect_protocol(printer):
    brand = printer.get('brand', '').lower().replace(' ', '').replace('-', '')
    proto = printer.get('protocol', '').lower()

    # Explicit protocol override
    if proto in ('bambu', 'bambu_mqtt'):    return 'bambu'
    if proto in ('moonraker', 'klipper'):  return 'moonraker'
    if proto in ('sdcp', 'websocket'):     return 'sdcp'
    if proto == 'octoprint':               return 'octoprint'

    # Brand-based detection
    if 'bambu' in brand:    return 'bambu'
    if 'creality' in brand: return 'moonraker'
    if 'elegoo' in brand:
        model = printer.get('model', '').lower()
        # Centauri Carbon uses SDCP, Neptune 4 series uses Moonraker
        if 'centauri' in model or 'carbon' in model:
            return 'sdcp'
        return 'moonraker'  # Neptune 4 series

    return 'moonraker'  # safe default


def poll_one(printer):
    proto = detect_protocol(printer)
    try:
        if proto == 'bambu':      return poll_bambu(printer)
        if proto == 'sdcp':       return poll_elegoo_sdcp(printer)
        if proto == 'octoprint':  return poll_octoprint(printer)
        return poll_moonraker(printer)
    except Exception as e:
        return {'id': printer['id'], 'online': False, 'error': str(e)}


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    try:
        raw = sys.stdin.read().strip()
        if not raw:
            print(json.dumps([]))
            return

        printers = json.loads(raw)
        if not isinstance(printers, list):
            printers = [printers]

        results = []
        threads = []
        lock = threading.Lock()

        def worker(p):
            r = poll_one(p)
            with lock:
                results.append(r)

        for p in printers:
            if not p.get('ip'):
                results.append({'id': p['id'], 'online': False, 'error': 'No IP configured'})
                continue
            t = threading.Thread(target=worker, args=(p,))
            t.daemon = True
            threads.append(t)
            t.start()

        for t in threads:
            t.join(timeout=TIMEOUT + 2)

        print(json.dumps(results))

    except Exception as e:
        print(json.dumps([{'error': str(e)}]))


if __name__ == '__main__':
    main()
