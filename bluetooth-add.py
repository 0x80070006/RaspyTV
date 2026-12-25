#!/usr/bin/python3
"""Recherche et jumelage d'une enceinte ou d'un casque Bluetooth, pour RaspyTV.

Tant que ce programme tourne, il cherche. Il écrit une ligne JSON par événement :
  {"event": "devices", "devices": [{"mac", "name", "rssi"}]}
  {"event": "pairing" | "paired", "mac"}
  {"event": "error", "message"}
Il lit sur son entrée : « pair AA:BB:CC:DD:EE:FF ». Entrée fermée : il s'arrête.
"""
import json
import re
import signal
import sys

import dbus
import dbus.mainloop.glib
import dbus.service
from gi.repository import GLib

BLUEZ, ADAPTER, DEVICE = 'org.bluez', 'org.bluez.Adapter1', 'org.bluez.Device1'
PROPERTIES, MANAGER = 'org.freedesktop.DBus.Properties', 'org.freedesktop.DBus.ObjectManager'
AGENT_PATH = '/org/raspytv/agent'
AUDIO_SINK = '0000110b-0000-1000-8000-00805f9b34fb'
FIND_SECONDS = 25


class Rejected(dbus.DBusException):
    _dbus_error_name = 'org.bluez.Error.Rejected'


class Agent(dbus.service.Object):
    """N'accepte que l'appareil choisi à l'écran : toute autre demande est refusée."""
    chosen = None

    def check(self, device):
        if self.chosen is None or str(device) != self.chosen:
            raise Rejected('Appareil non choisi')

    @dbus.service.method('org.bluez.Agent1', in_signature='', out_signature='')
    def Release(self):
        pass

    @dbus.service.method('org.bluez.Agent1', in_signature='', out_signature='')
    def Cancel(self):
        pass

    @dbus.service.method('org.bluez.Agent1', in_signature='ou', out_signature='')
    def RequestConfirmation(self, device, _passkey):
        self.check(device)

    @dbus.service.method('org.bluez.Agent1', in_signature='o', out_signature='')
    def RequestAuthorization(self, device):
        self.check(device)

    @dbus.service.method('org.bluez.Agent1', in_signature='os', out_signature='')
    def AuthorizeService(self, device, _uuid):
        self.check(device)

    @dbus.service.method('org.bluez.Agent1', in_signature='o', out_signature='s')
    def RequestPinCode(self, device):
        self.check(device)
        return '0000'  # code fixe des anciennes enceintes sans écran


def emit(event, **data):
    try:
        print(json.dumps({'event': event, **data}), flush=True)
    except BrokenPipeError:
        loop.quit()


def is_audio(props):
    kind = int(props.get('Class', 0))
    return ((kind >> 8) & 0x1F) == 4 or str(props.get('Icon', '')).startswith('audio-') \
        or AUDIO_SINK in [str(uuid).lower() for uuid in props.get('UUIDs', [])]


class Search:
    def __init__(self):
        self.bus = dbus.SystemBus()
        self.manager = dbus.Interface(self.bus.get_object(BLUEZ, '/'), MANAGER)
        self.path = next((path for path, faces in self.manager.GetManagedObjects().items() if ADAPTER in faces), None)
        if self.path is None:
            raise RuntimeError('Aucun adaptateur Bluetooth')
        adapter = self.bus.get_object(BLUEZ, self.path)
        self.adapter, self.settings = dbus.Interface(adapter, ADAPTER), dbus.Interface(adapter, PROPERTIES)
        if not self.settings.Get(ADAPTER, 'Powered'):
            self.settings.Set(ADAPTER, 'Powered', True)
        self.was_pairable = bool(self.settings.Get(ADAPTER, 'Pairable'))
        self.agent = Agent(self.bus, AGENT_PATH)
        self.agents = dbus.Interface(self.bus.get_object(BLUEZ, '/org/bluez'), 'org.bluez.AgentManager1')
        self.agents.RegisterAgent(AGENT_PATH, 'NoInputNoOutput')
        self.wanted, self.busy, self.deadline, self.sent = None, False, 0, None
        self.scanning = False
        self.scan(True)

    def scan(self, on):
        if on == self.scanning:
            return
        if on:
            # Bluetooth classique seul : c'est par là que passe le son, sans doublon « basse énergie ».
            self.adapter.SetDiscoveryFilter({'Transport': 'bredr'})
            self.adapter.StartDiscovery()
        else:
            try:
                self.adapter.StopDiscovery()
            except dbus.DBusException:
                pass
        self.scanning = on

    def found(self):
        for path, faces in self.manager.GetManagedObjects().items():
            props = faces.get(DEVICE)
            if props and props.get('Adapter') == self.path:
                yield str(path), props

    def tick(self):
        if self.busy:
            return True
        devices = []
        for path, props in self.found():
            if 'RSSI' not in props:  # connu, mais pas à portée en ce moment
                continue
            if self.wanted == str(props['Address']).upper():
                self.pair(path)
                return True
            if props.get('Paired') or not props.get('Name') or not is_audio(props):
                continue
            devices.append({'mac': str(props['Address']).upper(), 'name': str(props.get('Alias') or props['Name'])[:80], 'rssi': int(props['RSSI'])})
        if self.wanted and GLib.get_monotonic_time() > self.deadline:
            self.wanted = None
            emit('error', message='Appareil introuvable. Remets-le en mode jumelage, puis réessaie.')
        devices.sort(key=lambda device: device['name'].lower())
        signature = [(device['mac'], device['name']) for device in devices]
        if signature != self.sent and not self.wanted:
            self.sent = signature
            emit('devices', devices=devices)
        return True

    def want(self, mac):
        if self.busy:
            return
        self.wanted = mac
        self.deadline = GLib.get_monotonic_time() + FIND_SECONDS * 1_000_000
        emit('pairing', mac=mac)
        self.tick()

    def pair(self, path):
        mac, self.wanted, self.busy = self.wanted, None, True
        self.scan(False)  # chercher et jumeler en même temps fait échouer la connexion
        self.agent.chosen = path
        self.settings.Set(ADAPTER, 'Pairable', True)  # sans quoi la clé ne serait pas gardée
        remote = self.bus.get_object(BLUEZ, path)
        device, settings = dbus.Interface(remote, DEVICE), dbus.Interface(remote, PROPERTIES)

        def failed(error):
            print(f'{error.get_dbus_name()}: {error.get_dbus_message()}', file=sys.stderr, flush=True)
            self.finish()
            emit('error', message='Jumelage impossible. Vérifie que l’appareil clignote encore, puis réessaie.')
            self.scan(True)

        def paired():
            settings.Set(DEVICE, 'Trusted', True)  # il pourra se reconnecter tout seul
            device.Connect(reply_handler=done, error_handler=lambda error: (print(error, file=sys.stderr, flush=True), done()), timeout=25)

        def done():
            self.finish()
            emit('paired', mac=mac)
            loop.quit()

        def pair_failed(error):
            paired() if error.get_dbus_name() == 'org.bluez.Error.AlreadyExists' else failed(error)

        device.Pair(reply_handler=paired, error_handler=pair_failed, timeout=40)

    def finish(self):
        self.busy, self.agent.chosen = False, None
        self.settings.Set(ADAPTER, 'Pairable', self.was_pairable)

    def stop(self):
        self.scan(False)
        try:
            self.finish()
            self.agents.UnregisterAgent(AGENT_PATH)
        except dbus.DBusException:
            pass


def on_input(source, _condition):
    line = source.readline()
    if not line:
        loop.quit()
        return False
    match = re.fullmatch(r'pair ([0-9A-F]{2}(?::[0-9A-F]{2}){5})', line.strip(), re.I)
    if match:
        search.want(match.group(1).upper())
    return True


dbus.mainloop.glib.DBusGMainLoop(set_as_default=True)
loop = GLib.MainLoop()
try:
    search = Search()
except (dbus.DBusException, RuntimeError) as error:
    print(error, file=sys.stderr, flush=True)
    emit('error', message='Le Bluetooth du Raspberry Pi ne répond pas.')
    sys.exit(1)
GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, lambda: loop.quit() or False)
GLib.io_add_watch(sys.stdin, GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, on_input)
GLib.timeout_add(700, search.tick)
try:
    loop.run()
finally:
    search.stop()
