#!/usr/bin/env python3
"""Surfaces RaspyTV affichées au-dessus de tout, y compris d'un jeu Moonlight.

- le panneau, une bande de pellicule qu'on tire du bord gauche : applications, lecture en cours,
  son, réglages rapides, aide des boutons. Il s'ouvre avec Share, PS maintenu, ou la languette à la souris ;
- l'indicateur de volume, en bas à droite.

RaspyTV écrit l'état dans deux fichiers JSON (navigation, lecture et son) et commande ce processus
par un socket. Ce processus renvoie les actions de l'utilisateur sur le socket de RaspyTV.
"""
import ctypes
import glob
import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time

parent_pid = os.getppid()
ctypes.CDLL(None).prctl(1, signal.SIGTERM, 0, 0, 0)
if parent_pid == 1 or os.getppid() != parent_pid:
    sys.exit(0)

# Les polices du panneau sont livrées avec RaspyTV : déclarées à ce seul processus, sans rien installer.
try:
    fontconfig = ctypes.CDLL('libfontconfig.so.1')
    for weight in ('Regular', 'Bold'):
        fontconfig.FcConfigAppFontAddFile(None, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'assets', 'fonts', f'Panneau-{weight}.ttf').encode())
except OSError:
    pass

import gi
gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
gi.require_version('GdkPixbuf', '2.0')
gi.require_version('GtkLayerShell', '0.1')
gi.require_version('Pango', '1.0')
from gi.repository import Gdk, GdkPixbuf, GLib, Gtk, GtkLayerShell, Pango

SOCKET_PATH, STATE_PATH = sys.argv[1:3]
LAYER_SOCKET = sys.argv[3] if len(sys.argv) > 3 else None
PANEL_STATE_PATH = sys.argv[4] if len(sys.argv) > 4 else None
RUNTIME = os.environ.get('XDG_RUNTIME_DIR') or f'/run/user/{os.getuid()}'
# Présent tant que le panneau est ouvert : le service manette en déduit qu'il doit lui envoyer ses touches.
PANEL_FLAG = os.path.join(RUNTIME, 'raspytv-panel.open')
APP_DIR = os.path.dirname(os.path.abspath(__file__))

PANEL_WIDTH = 700
CLOSED_OFFSET = 4.0 - PANEL_WIDTH  # Quelques pixels restent à l'écran, sinon rien ne se redessine.
EDGE = 46                 # bord perforé, à droite du panneau
PANEL_IDLE_SECONDS = 60
SLIDE_US = 230000
# Souris : temps d'arrêt sur le bord gauche avant l'ouverture, pour ne pas ouvrir en passant.
DWELL_MS, DWELL_GAME_MS, LEAVE_MS = 220, 700, 900
VOLUME_SEGMENTS = 20
PANEL_VOLUME_SEGMENTS = 34
ART_SIZE = 132
AMBILIGHT_URL = 'http://127.0.0.1:8791/ambilight'

CSS = '''
* { font-family: "RaspyTV Panneau", "Cantarell", sans-serif; }
window { background: transparent; color: #fff3df; font-size: 19px; }
.ground { background: #0b0806; }
.muted { color: #b8ac99; }
.amber { color: #ffae3d; }
.clock { font-size: 46px; font-family: "RaspyTV Panneau Gras", "Cantarell", sans-serif; }
.battery { font-size: 21px; font-family: "RaspyTV Panneau Gras", "Cantarell", sans-serif; }
.heading { font-size: 21px; font-family: "RaspyTV Panneau Gras", "Cantarell", sans-serif; }

button { border: 0; background: transparent; box-shadow: none; text-shadow: none; color: #fff3df; padding: 0; outline: none; }
.tile { border-radius: 16px; min-height: 122px; }
.tile.dense { min-height: 96px; }
.tile label { font-size: 17px; }
.tile.tight label { font-size: 15px; }
.tile .state { font-size: 15px; color: #b8ac99; }
.tile.current label { color: #ffae3d; font-family: "RaspyTV Panneau Gras", "Cantarell", sans-serif; }
.row { border-radius: 14px; min-height: 62px; padding: 0 16px; }
.row label { font-size: 20px; }
.row .state { font-size: 17px; color: #b8ac99; }
.row.current .state { color: #ffae3d; }
.row.current.lit .state { color: #160c04; }
.play { border-radius: 14px; min-height: 60px; min-width: 100px; padding: 0 14px; }
.tile:hover, .row:hover, .play:hover { background: rgba(255, 243, 223, 0.08); }
/* Un seul signe pour la sélection, partout : la lampe s'allume derrière l'élément. */
.tile.lit, .row.lit, .play.lit { background: #fff3df; color: #160c04; }
.tile.lit label, .row.lit label, .row.lit .state, .tile.lit .state, .play.lit label, .tile.lit image, .row.lit image, .play.lit image { color: #160c04; }

.title { font-size: 27px; font-family: "RaspyTV Panneau Gras", "Cantarell", sans-serif; }
.artist { font-size: 20px; color: #b8ac99; }
.time { font-size: 18px; color: #b8ac99; min-width: 56px; }
scale { padding: 8px 0; }
scale trough { min-height: 6px; border: 0; border-radius: 3px; background: rgba(255, 243, 223, 0.18); }
scale highlight { border: 0; border-radius: 3px; background: #ffae3d; }
scale slider { min-width: 12px; min-height: 12px; margin: -5px; border-radius: 11px; background: #ffae3d; border: 0; box-shadow: none; }
scale.lit slider { min-width: 22px; min-height: 22px; margin: -10px; background: #fff3df; }
.volume-value { font-size: 21px; font-family: "RaspyTV Panneau Gras", "Cantarell", sans-serif; min-width: 66px; }
.volume-control { border-radius: 14px; padding: 12px 14px; }
.volume-control.focused { background: rgba(255, 243, 223, 0.13); }
.seg { min-width: 7px; min-height: 18px; border-radius: 2px; background: rgba(255, 243, 223, 0.18); }
.seg.on { background: #ffae3d; }
.volume-control.focused .seg.on { background: #fff3df; }
.silent .seg.on { background: rgba(255, 243, 223, 0.35); }
.small { border-radius: 22px; min-width: 42px; min-height: 42px; }
.small:hover { background: rgba(255, 243, 223, 0.16); }
.leave { border-radius: 14px; min-height: 48px; padding: 0 20px; background: rgba(255, 243, 223, 0.13); }
.leave:hover { background: #fff3df; color: #160c04; }
.leave label { font-size: 19px; }
.leave:hover label, .leave:hover image { color: #160c04; }
.osd { padding: 14px 20px; border-radius: 16px; background: rgba(8, 5, 3, 0.94); }
.hints label { font-size: 18px; }
.dim { background-color: rgba(0, 0, 0, 0.55); }
scrolledwindow undershoot, scrolledwindow overshoot { background: none; }
'''


def send(command):
    try:
        client = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        client.settimeout(.7)
        client.connect(SOCKET_PATH)
        client.sendall(json.dumps(command).encode('utf-8'))
        client.shutdown(socket.SHUT_WR)
        client.close()
    except OSError:
        pass


def icon(name, size=22):
    image = Gtk.Image.new_from_icon_name(name, Gtk.IconSize.LARGE_TOOLBAR)
    image.set_pixel_size(size)
    return image


def file_icon(path, fallback, size):
    if path and os.path.isfile(path):
        try:
            return Gtk.Image.new_from_pixbuf(GdkPixbuf.Pixbuf.new_from_file_at_scale(path, size, size, True))
        except GLib.Error:
            pass
    return icon(fallback, size)


def styled(widget, *classes):
    context = widget.get_style_context()
    for name in classes:
        context.add_class(name)
    return widget


def label(text, *classes, xalign=0.0):
    widget = Gtk.Label(label=text)
    widget.set_xalign(xalign)
    return styled(widget, *classes)


def clear(box):
    for child in box.get_children():
        box.remove(child)


def layer_window(keyboard=False):
    window = Gtk.Window(type=Gtk.WindowType.TOPLEVEL)
    window.set_decorated(False)
    window.set_resizable(False)
    window.set_accept_focus(keyboard)
    window.set_focus_on_map(False)
    visual = window.get_screen().get_rgba_visual()
    if visual:
        window.set_visual(visual)
    window.set_app_paintable(True)
    GtkLayerShell.init_for_window(window)
    GtkLayerShell.set_layer(window, GtkLayerShell.Layer.OVERLAY)
    GtkLayerShell.set_exclusive_zone(window, 0)
    GtkLayerShell.set_keyboard_mode(window, GtkLayerShell.KeyboardMode.NONE)
    return window


def segment_bar(count):
    bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=3)
    bar.set_valign(Gtk.Align.CENTER)
    segments = [styled(Gtk.Box(), 'seg') for _ in range(count)]
    for segment in segments:
        bar.pack_start(segment, False, False, 0)
    return bar, segments


def paint_segments(segments, value):
    lit = round(max(0, min(100, value)) / 100 * len(segments))
    for index, segment in enumerate(segments):
        context = segment.get_style_context()
        if index < lit:
            context.add_class('on')
        else:
            context.remove_class('on')


def volume_icon_name(value, muted):
    if muted or value <= 0:
        return 'audio-volume-muted-symbolic'
    return 'audio-volume-low-symbolic' if value < 34 else 'audio-volume-medium-symbolic' if value < 67 else 'audio-volume-high-symbolic'


def read_json(path):
    try:
        with open(path, 'r', encoding='utf-8') as stream:
            return json.load(stream)
    except (OSError, ValueError):
        return None


def fade(widget, window, target, on_done=None, hide=True, state={}):
    """Fondu d'opacité ; une seule animation par widget à la fois. hide=False garde la fenêtre affichée."""
    key = id(widget)
    if state.get(key):
        widget.remove_tick_callback(state.pop(key))
    if target > 0 and not window.get_visible():
        widget.set_opacity(0.0)
        window.show_all()
    start, started = widget.get_opacity(), GLib.get_monotonic_time()
    duration = 140000 if target > start else 200000

    def tick(_widget, _clock):
        progress = min(1.0, (GLib.get_monotonic_time() - started) / duration)
        widget.set_opacity(start + (target - start) * (1 - (1 - progress) ** 2))
        if progress < 1:
            return True
        state.pop(key, None)
        if target == 0 and hide:
            window.hide()
        if on_done:
            on_done()
        return False

    state[key] = widget.add_tick_callback(tick)



# ---------------------------------------------------------------- boutons de la DualShock 4

PAD_SHAPES = {
    'cross': ('#8db9f0', '<path d="M7.6 7.6l8.8 8.8M16.4 7.6l-8.8 8.8"/>'),
    'circle': ('#ff7d78', '<circle cx="12" cy="12" r="5.2"/>'),
    'triangle': ('#54e0ac', '<path d="M12 6.4l5.8 10H6.2z"/>'),
    'square': ('#eba0cf', '<path d="M7.4 7.4h9.2v9.2H7.4z"/>'),
}
PAD_TEXT = {'l1': 'L1', 'r1': 'R1', 'l2': 'L2', 'r2': 'R2', 'share': 'SHARE', 'options': 'OPTIONS', 'l3': 'L3', 'r3': 'R3'}


def pad_svg(name):
    ring = '<circle cx="12" cy="12" r="11.4" fill="#1f1b19" stroke="#6b6158" stroke-width=".8"/>'
    if name in PAD_SHAPES:
        color, shape = PAD_SHAPES[name]
        return 24, f'{ring}<g fill="none" stroke="{color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">{shape}</g>'
    if name == 'dpad':
        return 24, '<path d="M9 1.5h6a1 1 0 0 1 1 1V8h5.500a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H16v5.500a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V16H2.500a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1H8V2.500a1 1 0 0 1 1-1z" fill="#1f1b19" stroke="#fff3df" stroke-width="1.200"/>'
    if name == 'ps':
        return 24, ring + '<text x="12" y="16" text-anchor="middle" font-family="RaspyTV Panneau Gras" font-size="10.500" fill="#fff3df">PS</text>'
    if name in ('l3', 'r3', 'stick-left', 'stick-right'):
        text = {'stick-left': 'L', 'stick-right': 'R'}.get(name) or PAD_TEXT[name]
        press = '' if name.startswith('stick') else '<path d="M9.500 .8h5L12 4z" fill="#ffae3d"/>'
        return 24, f'{ring}<circle cx="12" cy="12" r="7.800" fill="none" stroke="#fff3df" stroke-width="1.200"/><text x="12" y="15.200" text-anchor="middle" font-family="RaspyTV Panneau Gras" font-size="8.500" fill="#fff3df">{text}</text>{press}'
    text = PAD_TEXT[name]
    width = {2: 32, 5: 46, 7: 58}[len(text)]
    size, base = (12, 16.4) if len(text) == 2 else (9.5, 15.4)
    return width, (f'<rect x=".6" y="2.600" width="{width - 1.2}" height="18.800" rx="{5 if len(text) == 2 else 9.4}" fill="#1f1b19" stroke="#fff3df" stroke-width="1.200"/>'
                   f'<text x="{width / 2}" y="{base}" text-anchor="middle" font-family="RaspyTV Panneau Gras" font-size="{size}" fill="#fff3df">{text}</text>')


def controller_present():
    """La manette crée sa batterie dans le noyau dès qu'elle est reliée, en Bluetooth comme en USB."""
    return bool(glob.glob('/sys/class/power_supply/ps-controller-battery-*') or glob.glob('/sys/class/power_supply/sony_controller_battery_*'))


glyph_cache = {}


OCTOPUS = ('M12 2.600c-3.300 0-5.700 2.500-5.700 5.700 0 2 .8 3.200 1.300 4.300.4 1-.3 1.900-1.500 1.900-1.300 0-1.900-.8-2.700-.4-.8.500-.3 2 1.600 2.300 1.700.2 3-.5 3.900-.2'
           '-.3 1.500-2 2.300-1.600 3.300.500 1 2.500.1 3.300-1.600.300-.700.500-1.300 1.400-1.300s1.100.600 1.400 1.300c.8 1.700 2.800 2.600 3.300 1.600.4-1-1.300-1.800-1.600-3.300.9-.3 2.200.4 3.900.2'
           ' 1.900-.3 2.400-1.800 1.600-2.300-.8-.4-1.400.4-2.700.4-1.200 0-1.900-.9-1.500-1.900.5-1.100 1.300-2.300 1.300-4.300 0-3.200-2.400-5.700-5.700-5.700z')


def octopus_icon(size):
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 24 24"><path d="{OCTOPUS}" fill="#ff9d6b"/>'
           '<g fill="#160c04"><rect x="8.500" y="8.400" width="2.500" height="1.300" rx=".6"/><rect x="13" y="8.400" width="2.500" height="1.300" rx=".6"/></g></svg>')
    try:
        return Gtk.Image.new_from_pixbuf(svg_pixbuf(svg))
    except GLib.Error:
        return icon('image-x-generic-symbolic', size)


def glyph(name, size=30):
    key = (name, size)
    if key not in glyph_cache:
        width, body = pad_svg(name)
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{round(width * size / 24)}" height="{size}" viewBox="0 0 {width} 24">{body}</svg>'
        try:
            glyph_cache[key] = svg_pixbuf(svg)
        except GLib.Error:
            glyph_cache[key] = None
    if glyph_cache[key] is None:
        return label(PAD_TEXT.get(name, name))
    image = Gtk.Image.new_from_pixbuf(glyph_cache[key])
    image.set_valign(Gtk.Align.CENTER)
    return image


# ---------------------------------------------------------------- indicateur de volume

class VolumeOsd:
    """Petit indicateur discret, en bas à droite : icône, barre segmentée, pourcentage."""

    def __init__(self):
        self.window = layer_window()
        # En bas à droite : en haut à droite, il masquerait l'horloge de l'accueil.
        GtkLayerShell.set_anchor(self.window, GtkLayerShell.Edge.BOTTOM, True)
        GtkLayerShell.set_anchor(self.window, GtkLayerShell.Edge.RIGHT, True)
        GtkLayerShell.set_margin(self.window, GtkLayerShell.Edge.BOTTOM, 14)
        GtkLayerShell.set_margin(self.window, GtkLayerShell.Edge.RIGHT, 36)
        self.box = styled(Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=12), 'osd')
        self.icon = icon('audio-volume-high-symbolic', 20)
        self.bar, self.segments = segment_bar(VOLUME_SEGMENTS)
        self.value = label('0 %', 'volume-value', xalign=1.0)
        self.box.pack_start(self.icon, False, False, 0)
        self.box.pack_start(self.bar, False, False, 0)
        self.box.pack_start(self.value, False, False, 0)
        self.window.add(self.box)
        self.timer = None

    def show(self, value, muted=False):
        if panel.is_open:
            return  # Le panneau affiche déjà le volume.
        value = max(0, min(100, int(value)))
        self.icon.set_from_icon_name(volume_icon_name(value, muted), Gtk.IconSize.LARGE_TOOLBAR)
        self.icon.set_pixel_size(20)
        self.value.set_text('Muet' if muted else f'{value} %')
        paint_segments(self.segments, value)
        context = self.box.get_style_context()
        context.add_class('silent') if muted else context.remove_class('silent')
        fade(self.box, self.window, 1.0)
        if self.timer:
            GLib.source_remove(self.timer)
        self.timer = GLib.timeout_add(1600, self.hide)

    def hide(self):
        self.timer = None
        fade(self.box, self.window, 0.0)
        return False


def format_time(seconds):
    seconds = max(0, int(seconds))
    hours, minutes, rest = seconds // 3600, seconds // 60 % 60, seconds % 60
    return f'{hours}:{minutes:02d}:{rest:02d}' if hours else f'{minutes}:{rest:02d}'


def controller_battery():
    for path in sorted(glob.glob('/sys/class/power_supply/ps-controller-battery-*') + glob.glob('/sys/class/power_supply/sony_controller_battery_*')):
        try:
            capacity = int(open(os.path.join(path, 'capacity')).read().strip())
            status = open(os.path.join(path, 'status')).read().strip()
        except (OSError, ValueError):
            continue
        address = os.path.basename(path).split('battery-')[-1].split('battery_')[-1].upper()
        return max(0, min(100, capacity)), status, address
    return None, '', ''




def small_button(callback, tooltip):
    """Bouton pour la souris seulement : la manette a ses propres touches, il ne prend pas la sélection."""
    button = styled(Gtk.Button(), 'small')
    button.set_can_focus(False)
    button.set_tooltip_text(tooltip)
    button.set_valign(Gtk.Align.CENTER)
    button.connect('clicked', lambda _b: callback())
    return button


def set_image(button, image):
    if button.get_child():
        button.remove(button.get_child())
    button.add(image)
    image.show()


class VolumeControl(Gtk.EventBox):
    """Barre de son segmentée : gauche et droite pour régler, ✕ ou un clic sur le haut-parleur pour couper."""

    def __init__(self, on_change, on_mute):
        super().__init__()
        self.on_change, self.on_mute = on_change, on_mute
        self.value = 0
        self.set_can_focus(True)
        self.set_visible_window(False)
        box = styled(Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8), 'volume-control')
        self.bar, self.segments = segment_bar(PANEL_VOLUME_SEGMENTS)
        self.label = label('0 %', 'volume-value', xalign=1.0)
        self.mute = small_button(self.on_mute, 'Couper le son')
        self.less = small_button(lambda: self.step(-1), 'Baisser')
        self.more = small_button(lambda: self.step(1), 'Monter')
        for widget in (self.mute, self.less, self.bar, self.more):
            box.pack_start(widget, False, False, 0)
        self.set_pad(False)
        box.pack_end(self.label, False, False, 0)
        self.box = box
        self.add(box)
        self.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.KEY_PRESS_MASK)
        self.connect('button-press-event', self.on_click)
        self.connect('focus-in-event', lambda *_a: styled(self.box, 'focused') and False)
        self.connect('focus-out-event', lambda *_a: self.box.get_style_context().remove_class('focused') or False)

    def set_pad(self, pad):
        set_image(self.less, glyph('l1', 26) if pad else icon('list-remove-symbolic', 24))
        set_image(self.more, glyph('r1', 26) if pad else icon('list-add-symbolic', 24))

    def set_value(self, value, muted=False):
        self.value = max(0, min(100, int(value)))
        set_image(self.mute, icon(volume_icon_name(self.value, muted), 26))
        self.label.set_text('Coupé' if muted else f'{self.value} %')
        context = self.box.get_style_context()
        context.add_class('silent') if muted else context.remove_class('silent')
        paint_segments(self.segments, self.value)

    def change(self, value):
        self.set_value(value)
        self.on_change(self.value)

    def step(self, direction):
        # Pas de 5 %, aligné sur les multiples de 5 : comme L1 et R1.
        self.change(self.value // 5 * 5 + 5 if direction > 0 else (self.value + 4) // 5 * 5 - 5)

    def on_click(self, _widget, event):
        self.grab_focus()
        allocation = self.bar.get_allocation()
        x, _y = self.translate_coordinates(self.bar, event.x, event.y)
        if allocation.width > 0 and -10 <= x <= allocation.width + 10:
            self.change(round(x / allocation.width * 100))
        return True


class Dim:
    """Voile noir à 50 % derrière le panneau : il assombrit tout l'écran, jeu compris."""

    def __init__(self, on_click):
        self.window = layer_window()
        for edge in (GtkLayerShell.Edge.TOP, GtkLayerShell.Edge.BOTTOM, GtkLayerShell.Edge.LEFT, GtkLayerShell.Edge.RIGHT):
            GtkLayerShell.set_anchor(self.window, edge, True)
        GtkLayerShell.set_exclusive_zone(self.window, -1)  # Couvre aussi les zones réservées par d'autres surfaces.
        events = Gtk.EventBox()
        events.set_visible_window(False)
        events.connect('button-press-event', lambda *_args: on_click() or True)
        self.box = styled(Gtk.Box(), 'dim')
        self.box.set_hexpand(True)
        self.box.set_vexpand(True)
        events.add(self.box)
        self.window.add(events)


def svg_pixbuf(svg):
    loader = GdkPixbuf.PixbufLoader.new_with_type('svg')
    loader.write(svg.encode())
    loader.close()
    return loader.get_pixbuf()


def screen_height():
    display = Gdk.Display.get_default()
    monitor = (display.get_primary_monitor() or display.get_monitor(0)) if display else None
    return monitor.get_geometry().height if monitor else 1080


def film_edge(width, height):
    """Le bord perforé de la pellicule : de vrais trous, on voit la télé au travers."""
    hole, tall, pitch, radius = width * .44, 26, 48, 6
    left, y, holes = (width - hole) / 2, (height % pitch) / 2 + (pitch - 26) / 2, ''
    while y + tall < height:
        holes += (f'M{left + radius} {y}h{hole - 2 * radius}a{radius} {radius} 0 0 1 {radius} {radius}v{tall - 2 * radius}'
                  f'a{radius} {radius} 0 0 1 -{radius} {radius}h-{hole - 2 * radius}a{radius} {radius} 0 0 1 -{radius} -{radius}'
                  f'v-{tall - 2 * radius}a{radius} {radius} 0 0 1 {radius} -{radius}z')
        y += pitch
    return svg_pixbuf(f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}">'
                      f'<path fill="#1d150f" fill-rule="evenodd" d="M0 0h{width}v{height}h-{width}z{holes}"/></svg>')


class Handle:
    """Languette au bord gauche : un bout de pellicule qui dépasse. Toujours là sur l'accueil, invisible
    pendant un film ou un jeu, mais le bord reste sensible à la souris."""

    def __init__(self):
        self.window = layer_window()
        GtkLayerShell.set_anchor(self.window, GtkLayerShell.Edge.LEFT, True)
        self.area = Gtk.EventBox()
        self.area.set_visible_window(True)
        self.image = Gtk.Image.new_from_pixbuf(film_edge(22, 192))
        self.area.add(self.image)
        self.window.add(self.area)
        self.timer = self.shown = self.peek_timer = None
        self.in_game, self.data = False, {}
        self.area.add_events(Gdk.EventMask.ENTER_NOTIFY_MASK | Gdk.EventMask.LEAVE_NOTIFY_MASK | Gdk.EventMask.BUTTON_PRESS_MASK)
        self.area.connect('enter-notify-event', self.enter)
        self.area.connect('leave-notify-event', self.leave)
        self.area.connect('button-press-event', lambda *_a: self.fire() or True)

    def update(self, data):
        self.data = data
        self.in_game = bool(data.get('nativeMode'))
        if data.get('artMode') and self.peek_timer is None:
            self.shown = None
            self.window.hide()
            return
        shown = not self.in_game and (not (data.get('activeId') or data.get('artMode')) or self.peek_timer is not None)
        if shown != self.shown:
            self.shown = shown
            width, height = (22, 192) if shown else (6, 700)
            self.area.set_size_request(width, height)
            self.window.resize(width, height)
        self.window.show_all()
        self.image.set_visible(shown)

    def peek(self):
        """La souris bouge dans une application : la languette se montre trois secondes."""
        if self.peek_timer:
            GLib.source_remove(self.peek_timer)
        self.peek_timer = GLib.timeout_add(3000, self.end_peek)
        self.update(self.data)

    def end_peek(self):
        self.peek_timer = None
        self.update(self.data)
        return False

    def enter(self, *_args):
        self.leave()
        self.timer = GLib.timeout_add(DWELL_GAME_MS if self.in_game else DWELL_MS, self.fire)
        return False

    def leave(self, *_args):
        if self.timer:
            GLib.source_remove(self.timer)
            self.timer = None
        return False

    def fire(self):
        self.timer = None
        panel.open(by_mouse=True)
        return False


# Aide des boutons : ce que fait vraiment gamepad.json (service telecomhand-gamepad).
BUTTON_HELP = (
    (('cross',), 'Valider'),
    (('circle',), 'Retour'),
    (('square',), 'Lecture ou pause'),
    (('triangle',), 'Résumé du film, options'),
    (('dpad',), 'Se déplacer'),
    (('l1', 'r1'), 'Volume'),
    (('l2', 'r2'), 'Piste précédente, suivante'),
    (('share',), 'Ouvrir ce panneau'),
    (('options',), 'Réglages'),
    (('ps',), 'Accueil, puis retour où tu étais'),
    (('stick-left', 'l3'), 'Pointeur, clic'),
    (('stick-right', 'r3'), 'Défiler, clic droit'),
)
POINTER_HELP = (
    ('input-mouse-symbolic', 'Clic', 'Ouvrir, choisir'),
    ('input-mouse-symbolic', 'Clic droit', 'Résumé du film'),
    ('input-mouse-symbolic', 'Molette', 'Changer de rubrique'),
    ('input-mouse-symbolic', 'Glisser', 'Faire défiler les films'),
    ('input-mouse-symbolic', 'Bord gauche', 'Ouvrir ce panneau, partout'),
    ('phone-symbolic', 'Croix et OK', 'Se déplacer, valider'),
    ('phone-symbolic', 'Options', 'Résumé du film'),
    ('phone-symbolic', 'Panneau', 'Ouvrir ce panneau, partout'),
    ('phone-symbolic', 'Souris', 'Déplacer le pointeur'),
    ('phone-symbolic', 'Clavier', 'Écrire dans une recherche'),
)


class Panel:
    def __init__(self):
        # Le voile est créé et affiché avant le panneau : à ordre égal, la dernière surface passe devant.
        self.dim = Dim(self.close)
        self.window = layer_window(keyboard=True)
        for edge in (GtkLayerShell.Edge.LEFT, GtkLayerShell.Edge.TOP, GtkLayerShell.Edge.BOTTOM):
            GtkLayerShell.set_anchor(self.window, edge, True)
        self.window.set_size_request(PANEL_WIDTH, -1)
        self.is_open = False
        self.navigation, self.navigation_signature = {}, None
        self.state = {}
        self.art_path = self.outputs_signature = self.tick_timer = self.leave_timer = None
        self.seek_timer = self.volume_timer = self.slide_tick = None
        self.seek_hold_until = self.volume_hold_until = self.last_input = self.position = 0.0
        self.controller_address, self.controller_bluetooth, self.capacity = '', False, None
        self.outputs_open = self.by_mouse = False
        self.bt_signature, self.bt_hold_until = None, 0.0
        self.offset = CLOSED_OFFSET
        self.hint_signature = self.lit = None
        self.pad = False

        outer = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL)
        body = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        body.set_size_request(PANEL_WIDTH - EDGE, -1)
        for side, margin in (('start', 34), ('end', 14), ('top', 34), ('bottom', 26)):
            getattr(body, f'set_margin_{side}')(margin)
        body.pack_start(self.build_header(), False, False, 0)
        self.stack = Gtk.Stack()
        self.stack.set_homogeneous(False)
        for name, builder in (('main', self.build_main), ('buttons', self.build_buttons), ('power', self.build_power), ('bluetooth', self.build_bluetooth)):
            scroller = Gtk.ScrolledWindow()
            scroller.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.EXTERNAL)
            page = builder()
            scroller.add(page)
            scroller.get_child().set_shadow_type(Gtk.ShadowType.NONE)
            page.set_focus_vadjustment(scroller.get_vadjustment())
            self.stack.add_named(scroller, name)
        body.pack_start(self.stack, True, True, 0)
        self.hints = styled(Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=26), 'hints')
        self.hints.set_size_request(-1, 34)
        body.pack_start(self.hints, False, False, 0)
        edge = Gtk.Image.new_from_pixbuf(film_edge(EDGE, screen_height()))
        ground = styled(Gtk.Box(), 'ground')
        ground.pack_start(body, True, True, 0)
        outer.pack_start(ground, True, True, 0)
        outer.pack_end(edge, False, False, 0)
        events = Gtk.EventBox()
        events.set_visible_window(False)
        events.set_above_child(False)
        events.add(outer)
        self.window.add(events)
        self.window.add_events(Gdk.EventMask.ENTER_NOTIFY_MASK | Gdk.EventMask.LEAVE_NOTIFY_MASK)
        self.window.connect('enter-notify-event', self.mouse_enter)
        self.window.connect('leave-notify-event', self.mouse_leave)
        self.window.connect('key-press-event', self.on_key_press)
        self.window.connect('set-focus', lambda _window, widget: self.light(widget))
        events.show_all()

    # --- construction

    def build_header(self):
        row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=12)
        self.clock = label('', 'clock')
        row.pack_start(self.clock, True, True, 4)
        self.battery_icon = icon('input-gaming-symbolic', 24)
        self.battery = label('', 'battery', xalign=1.0)
        row.pack_end(self.battery, False, False, 0)
        row.pack_end(self.battery_icon, False, False, 0)
        row.set_margin_end(16)
        row.set_margin_bottom(16)
        return row

    def tile(self, image, text, callback, current=False, state=None):
        button = styled(Gtk.Button(), 'tile', *(['current'] if current else []))
        content = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=7)
        content.set_valign(Gtk.Align.CENTER)
        content.pack_start(image, False, False, 0)
        caption = label(text, xalign=0.5)
        caption.set_ellipsize(Pango.EllipsizeMode.END)
        caption.set_max_width_chars(13)
        content.pack_start(caption, False, False, 0)
        if state is not None:
            content.pack_start(state, False, False, 0)
        button.add(content)
        button.hint = 'Ouvrir'
        button.connect('clicked', lambda _b: callback())
        return button

    def row(self, image, text, callback, hint='Choisir', state='', current=False):
        button = styled(Gtk.Button(), 'row', *(['current'] if current else []))
        content = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=16)
        content.pack_start(image, False, False, 0)
        name = label(text)
        name.set_ellipsize(Pango.EllipsizeMode.END)
        content.pack_start(name, True, True, 0)
        button.name_label, button.state_label = name, label(state, 'state', xalign=1.0)
        content.pack_end(button.state_label, False, False, 0)
        button.add(content)
        button.hint = hint
        button.connect('clicked', lambda _b: callback())
        return button

    def build_main(self):
        page = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=30)
        self.apps = Gtk.Grid(column_spacing=6, row_spacing=6, column_homogeneous=True)
        page.pack_start(self.apps, False, False, 0)

        # Lecture en cours : hauteur fixe, pour que rien ne saute quand l'état arrive.
        media = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
        media.set_margin_end(14)
        row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=20)
        self.art = Gtk.Image()
        self.art.set_size_request(ART_SIZE, ART_SIZE)
        text = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        text.set_valign(Gtk.Align.CENTER)
        self.title = label('', 'title')
        self.title.set_line_wrap(True)
        self.title.set_lines(2)
        self.title.set_ellipsize(Pango.EllipsizeMode.END)
        self.title.set_max_width_chars(30)
        self.artist = label('', 'artist')
        self.artist.set_ellipsize(Pango.EllipsizeMode.END)
        self.artist.set_max_width_chars(38)
        text.pack_start(self.title, False, False, 0)
        text.pack_start(self.artist, False, False, 0)
        row.pack_start(self.art, False, False, 0)
        row.pack_start(text, True, True, 0)
        media.pack_start(row, False, False, 0)
        self.progress = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=12)
        self.elapsed = label('0:00', 'time')
        self.scale = Gtk.Scale.new_with_range(Gtk.Orientation.HORIZONTAL, 0, 1, 1)
        self.scale.set_draw_value(False)
        self.scale.connect('change-value', self.on_seek)
        self.duration = label('0:00', 'time', xalign=1.0)
        self.progress.pack_start(self.elapsed, False, False, 0)
        self.progress.pack_start(self.scale, True, True, 0)
        self.progress.pack_start(self.duration, False, False, 0)
        media.pack_start(self.progress, False, False, 0)
        self.controls = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=10)
        self.controls.set_halign(Gtk.Align.CENTER)
        self.previous_button = self.control('media-skip-backward-symbolic', 'l2', 'previous', 'Piste précédente')
        self.play_button = self.control('media-playback-start-symbolic', 'square', 'toggle', 'Lecture ou pause')
        self.next_button = self.control('media-skip-forward-symbolic', 'r2', 'next', 'Piste suivante')
        media.pack_start(self.controls, False, False, 0)
        page.pack_start(media, False, False, 0)

        sound = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2)
        self.volume = VolumeControl(self.on_volume, self.toggle_mute)
        sound.pack_start(self.volume, False, False, 0)
        self.output_button = self.row(icon('audio-volume-high-symbolic', 26), 'Sortie audio', self.toggle_outputs, 'Changer de sortie', 'Changer')
        sound.pack_start(self.output_button, False, False, 0)
        self.outputs = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        self.outputs.set_margin_start(42)
        sound.pack_start(self.outputs, False, False, 0)
        page.pack_start(sound, False, False, 0)

        self.quick = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, homogeneous=True)
        self.ambilight_state = label('…', 'state', xalign=0.5)
        self.quick.pack_start(self.tile(icon('preferences-system-symbolic', 30), 'Réglages', lambda: self.leave_with({'action': 'settings'})), True, True, 0)
        light = self.tile(icon('weather-clear-symbolic', 30), 'Ambilight', lambda: self.ambilight_request({'toggle': True}), state=self.ambilight_state)
        light.hint = 'Allumer ou éteindre'
        self.quick.pack_start(light, True, True, 0)
        self.help_tile = self.tile(icon('input-gaming-symbolic', 30), 'Boutons', lambda: self.show_page('buttons'))
        self.quick.pack_start(self.help_tile, True, True, 0)
        self.keyboard_tile = self.tile(icon('input-keyboard-symbolic', 30), 'Clavier', lambda: self.leave_with({'action': 'keyboard'}))
        self.quick.pack_start(self.keyboard_tile, True, True, 0)
        self.power_tile = self.tile(icon('system-shutdown-symbolic', 30), 'Éteindre', lambda: self.show_page('power'))
        self.quick.pack_start(self.power_tile, True, True, 0)
        page.pack_start(self.quick, False, False, 0)
        return page

    def control(self, icon_name, pad, op, hint):
        button = styled(Gtk.Button(), 'play')
        content = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=14)
        content.set_halign(Gtk.Align.CENTER)
        button.image = icon(icon_name, 26)
        button.pad_glyph = glyph(pad, 26)
        button.pad_glyph.set_no_show_all(True)
        content.pack_start(button.pad_glyph, False, False, 0)
        content.pack_start(button.image, False, False, 0)
        button.add(content)
        button.hint = hint
        button.connect('clicked', lambda _b: self.media(op))
        self.controls.pack_start(button, False, False, 0)
        return button

    def build_buttons(self):
        page = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=9)
        self.pad_help = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=9)
        self.pointer_help = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=9)
        for help_box in (self.pad_help, self.pointer_help):
            help_box.set_no_show_all(True)
            page.pack_start(help_box, False, False, 0)
        self.fill_pad_help(self.pad_help)
        self.fill_pointer_help(self.pointer_help)
        page.pack_start(self.row(icon('go-previous-symbolic', 24), 'Revenir au panneau', self.back, 'Revenir'), False, False, 14)
        return page

    def fill_pointer_help(self, page):
        for title, name in (('À la souris', 'input-mouse-symbolic'), ('Avec le téléphone (TelecomHand)', 'phone-symbolic')):
            heading = label(title, 'heading')
            heading.set_margin_top(10)
            page.pack_start(heading, False, False, 6)
            for icon_name, gesture, text in POINTER_HELP:
                if icon_name != name:
                    continue
                row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=16)
                row.set_size_request(-1, 40)
                key = label(gesture, 'amber')
                key.set_size_request(150, -1)
                row.pack_start(icon(icon_name, 26), False, False, 4)
                row.pack_start(key, False, False, 0)
                row.pack_start(label(text), True, True, 0)
                page.pack_start(row, False, False, 0)

    def fill_pad_help(self, page):
        page.pack_start(label('Les boutons de la manette', 'heading'), False, False, 6)
        for names, text in BUTTON_HELP:
            row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
            keys = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
            keys.set_size_request(130, 40)
            for name in names:
                keys.pack_start(glyph(name, 34), False, False, 0)
            row.pack_start(keys, False, False, 0)
            row.pack_start(label(text), True, True, 0)
            page.pack_start(row, False, False, 0)
        game = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        game.set_margin_top(12)
        keys = Gtk.Box()
        keys.set_size_request(130, 40)
        keys.pack_start(glyph('ps', 34), False, False, 0)
        game.pack_start(keys, False, False, 0)
        note = label('Maintenu 1 seconde : ce panneau, même en plein jeu. En jeu, tous les autres boutons vont au jeu.', 'amber')
        note.set_line_wrap(True)
        note.set_max_width_chars(44)
        game.pack_start(note, True, True, 0)
        page.pack_start(game, False, False, 0)

    def set_pad(self, pad):
        """Manette reliée : le dessin de ses boutons partout. Sinon : des boutons à cliquer."""
        self.pad = pad
        self.volume.set_pad(pad)
        for button in (self.previous_button, self.play_button, self.next_button):
            button.pad_glyph.set_visible(pad)
        for box, shown in ((self.pad_help, pad), (self.pointer_help, not pad)):
            box.set_no_show_all(False)
            box.show_all()
            box.set_visible(shown)
            box.set_no_show_all(True)
        image, caption = self.help_tile.get_child().get_children()[:2]
        image.set_from_icon_name('input-gaming-symbolic' if pad else 'help-about-symbolic', Gtk.IconSize.LARGE_TOOLBAR)
        image.set_pixel_size(30)
        caption.set_text('Boutons' if pad else 'Aide')
        self.battery.set_visible(pad)
        self.battery_icon.set_visible(pad)
        self.hint_signature = None
        self.update_hints(self.window.get_focus())

    def build_power(self):
        page = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        page.pack_start(label('Éteindre', 'heading'), False, False, 6)
        self.off_button = self.row(icon('input-gaming-symbolic', 26), 'Éteindre la manette', self.power_off_controller, 'Éteindre la manette')
        self.shutdown_button = self.row(icon('system-shutdown-symbolic', 26), 'Éteindre le Raspberry Pi', lambda: self.system_power('poweroff'), 'Éteindre le Raspberry Pi')
        reboot = self.row(icon('view-refresh-symbolic', 26), 'Redémarrer le Raspberry Pi', lambda: self.system_power('reboot'), 'Redémarrer')
        self.power_cancel = self.row(icon('go-previous-symbolic', 26), 'Annuler', self.back, 'Revenir')
        for button in (self.power_cancel, self.off_button, reboot, self.shutdown_button):
            page.pack_start(button, False, False, 0)
        return page

    # --- ajout d'une enceinte ou d'un casque Bluetooth

    def build_bluetooth(self):
        page = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        page.pack_start(label('Ajouter un appareil Bluetooth', 'heading'), False, False, 6)
        guide = label('Mets ton enceinte ou ton casque en mode jumelage : garde son bouton Bluetooth appuyé jusqu’à ce qu’il clignote.', 'muted')
        guide.set_line_wrap(True)
        guide.set_max_width_chars(52)
        guide.set_margin_bottom(14)
        page.pack_start(guide, False, False, 0)
        self.bt_devices = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        page.pack_start(self.bt_devices, False, False, 0)
        self.bt_status = label('', 'amber')
        self.bt_status.set_line_wrap(True)
        self.bt_status.set_max_width_chars(52)
        page.pack_start(self.bt_status, False, False, 12)
        self.bt_retry = self.row(icon('view-refresh-symbolic', 24), 'Chercher à nouveau', self.bluetooth_scan, 'Chercher')
        self.bt_retry.show_all()
        self.bt_retry.set_no_show_all(True)
        self.bt_retry.hide()
        page.pack_start(self.bt_retry, False, False, 0)
        self.bt_back = self.row(icon('go-previous-symbolic', 24), 'Revenir au panneau', self.back, 'Revenir')
        page.pack_start(self.bt_back, False, False, 0)
        return page

    def bluetooth_scan(self):
        self.last_input = time.monotonic()
        self.set_bluetooth_add({'phase': 'scanning', 'devices': []})
        self.bt_hold_until = time.monotonic() + 1.0   # l'état écrit juste avant l'appui est périmé
        send({'action': 'bluetooth-scan', 'on': True})

    def set_bluetooth_add(self, add):
        if self.stack.get_visible_child_name() != 'bluetooth':
            return
        phase, devices = add.get('phase') or 'idle', add.get('devices') or []
        if phase in ('scanning', 'pairing'):
            self.last_input = time.monotonic()   # le panneau ne se replie pas pendant une recherche
        signature = json.dumps(add, sort_keys=True)
        if signature == self.bt_signature:
            return
        self.bt_signature = signature
        focus = self.window.get_focus()
        kept = getattr(focus, 'target', None) if focus is not None and focus.is_ancestor(self.bt_devices) else None
        clear(self.bt_devices)
        for device in [] if phase == 'done' else devices:
            mac = device.get('mac')
            state = 'Connexion…' if phase == 'pairing' and mac == add.get('target') else 'Ajouter'
            button = self.row(icon('audio-speakers-symbolic', 24), device.get('name') or 'Appareil', lambda mac=mac: send({'action': 'bluetooth-pair', 'mac': mac}), 'Ajouter cet appareil', state)
            button.target = mac
            self.bt_devices.pack_start(button, False, False, 0)
        self.bt_devices.show_all()
        self.bt_status.set_text({
            'scanning': 'Recherche d’autres appareils…' if devices else 'Recherche en cours…',
            'pairing': 'Connexion en cours, garde l’appareil allumé.',
            'ended': '' if devices else 'Aucun appareil trouvé. Vérifie qu’il clignote et qu’il est près de la TV.',
        }.get(phase, add.get('message') or ''))
        self.bt_retry.set_visible(phase in ('ended', 'error'))
        rows = self.bt_devices.get_children()
        same = [row for row in rows if row.target == kept]
        if same:
            same[0].grab_focus()
        elif focus is None or kept is not None or focus is self.bt_back or not focus.get_mapped():
            (rows or [self.bt_retry if self.bt_retry.get_visible() else self.bt_back])[0].grab_focus()

    # --- navigation vers une application

    def set_navigation(self, data):
        self.navigation = data
        signature = json.dumps([data.get('apps'), data.get('activeId'), data.get('nativeMode')], sort_keys=True)
        if signature == self.navigation_signature:
            return
        self.navigation_signature = signature
        focused = self.window.get_focus()
        kept = getattr(focused, 'target', None) if focused is not None else None
        clear(self.apps)
        game = bool(data.get('nativeMode'))
        active = None if game else data.get('activeId')
        tiles = [('home', icon('go-home-symbolic', 44), 'Quitter le jeu' if game else 'Accueil', {'action': 'home'}, not active and not game)]
        tiles += [(app.get('id'), file_icon(app.get('icon', ''), 'application-x-executable-symbolic', 48), app.get('name', 'Application'),
                   {'action': 'launch', 'id': app.get('id')}, app.get('id') == active) for app in data.get('apps', [])]
        if not game:
            tiles.append(('moonlight', icon('applications-games-symbolic', 44), 'Jeux du PC', {'action': 'moonlight'}, False))
            tiles.append(('art', icon('image-x-generic-symbolic', 44), 'Tableau', {'action': 'art'}, False))
            tiles.append(('aquarium', octopus_icon(46), 'Aquarium', {'action': 'aquarium'}, False))
        columns = 5 if len(tiles) <= 10 else 6
        for index, (target, image, text, command, current) in enumerate(tiles):
            button = self.tile(image, text, lambda command=command: self.leave_with(command), current)
            button.target = target
            if columns == 6:
                styled(button, 'tight')
            if len(tiles) > 12:
                styled(button, 'dense')
            self.apps.attach(button, index % columns, index // columns, 1, 1)
            button.show_all()
            if kept == target and self.is_open:
                button.grab_focus()
        self.keyboard_tile.set_visible(game)

    def leave_with(self, command):
        self.close()
        send(command)

    def show_page(self, name):
        self.stack.set_visible_child_name(name)
        if name == 'power':
            self.off_button.set_visible(self.controller_bluetooth and bool(self.controller_address))
            self.power_cancel.grab_focus()
        elif name == 'buttons':
            self.targets()[0].grab_focus()
        elif name == 'bluetooth':
            self.bt_signature = None
            self.bt_back.grab_focus()
            self.bluetooth_scan()

    def back(self):
        """○ : referme la page ou la liste ouverte, puis le panneau."""
        if not self.is_open:
            return
        page = self.stack.get_visible_child_name()
        if page == 'bluetooth':
            send({'action': 'bluetooth-scan', 'on': False})
            self.show_page('main')
            if not self.outputs_open:
                self.toggle_outputs()
        elif page != 'main':
            self.show_page('main')
            self.quick.get_children()[2].grab_focus() if page == 'buttons' else self.power_tile.grab_focus()
        elif self.outputs_open:
            self.toggle_outputs()
        else:
            self.close()

    # --- ouverture et fermeture

    def toggle(self):
        self.close() if self.is_open else self.open()

    def slide(self, target, on_done=None):
        """Seule la position change : la bande n'est jamais redessinée pendant le mouvement."""
        if self.slide_tick:
            GLib.source_remove(self.slide_tick)
        start, started = self.offset, GLib.get_monotonic_time()

        def tick():
            progress = min(1.0, (GLib.get_monotonic_time() - started) / SLIDE_US)
            self.offset = start + (target - start) * (1 - (1 - progress) ** 3)
            GtkLayerShell.set_margin(self.window, GtkLayerShell.Edge.LEFT, round(self.offset))
            if progress < 1:
                return True
            self.slide_tick = None
            if on_done:
                on_done()
            return False

        # Minuterie et non horloge d'images : hors de l'écran, une surface ne reçoit plus d'images.
        self.slide_tick = GLib.timeout_add(16, tick)

    def open(self, by_mouse=False):
        if self.is_open:
            return
        osd.hide()
        self.is_open, self.by_mouse = True, by_mouse
        self.last_input = time.monotonic()
        try:
            with open(PANEL_FLAG, 'w'):
                pass
        except OSError:
            pass
        send({'action': 'tv-panel-state', 'open': True})
        threading.Thread(target=self.detect_connection, daemon=True).start()
        self.ambilight_request()
        self.outputs_open = False
        self.outputs.hide()
        self.stack.set_visible_child_name('main')
        state = (read_json(PANEL_STATE_PATH) or {}) if PANEL_STATE_PATH else {}
        if time.time() * 1000 - (state.get('updatedAt') or 0) > 4000:
            state['media'] = None   # Lecture périmée : la vraie arrive dans la seconde.
        self.apply_state(state)
        self.update_clock()
        self.update_controller()
        fade(self.dim.box, self.dim.window, 1.0)
        GtkLayerShell.set_margin(self.window, GtkLayerShell.Edge.LEFT, round(self.offset))
        self.window.show()
        GtkLayerShell.set_keyboard_mode(self.window, GtkLayerShell.KeyboardMode.EXCLUSIVE)
        self.window.present()
        self.slide(0)
        GLib.idle_add(self.initial_focus)
        self.tick_timer = GLib.timeout_add(250, self.tick)

    def initial_focus(self):
        # L'endroit où l'on est : ↑ ↓ ← → mènent partout depuis là, et ✕ sans bouger ne change rien.
        tiles = sorted(self.apps.get_children(), key=lambda child: (self.apps.child_get_property(child, 'top-attach'), self.apps.child_get_property(child, 'left-attach')))
        current = [tile for tile in tiles if tile.get_style_context().has_class('current')]
        if tiles:
            (current or tiles)[0].grab_focus()
        self.update_hints(self.window.get_focus())
        return False

    def close(self):
        if not self.is_open:
            return
        if self.stack.get_visible_child_name() == 'bluetooth':
            send({'action': 'bluetooth-scan', 'on': False})
        self.is_open = False
        self.cancel_leave()
        GtkLayerShell.set_keyboard_mode(self.window, GtkLayerShell.KeyboardMode.NONE)
        self.slide(CLOSED_OFFSET, self.window.hide)
        fade(self.dim.box, self.dim.window, 0.0)
        if self.tick_timer:
            GLib.source_remove(self.tick_timer)
            self.tick_timer = None
        try:
            os.unlink(PANEL_FLAG)
        except OSError:
            pass
        send({'action': 'tv-panel-state', 'open': False})

    # Ouvert en passant la souris sur le bord : il se replie quand la souris s'en va.
    def cancel_leave(self):
        if self.leave_timer:
            GLib.source_remove(self.leave_timer)
            self.leave_timer = None

    def mouse_enter(self, *_args):
        self.cancel_leave()
        return False

    def mouse_leave(self, _widget, event):
        if self.is_open and self.by_mouse and event.detail != Gdk.NotifyType.INFERIOR:
            self.cancel_leave()
            self.leave_timer = GLib.timeout_add(LEAVE_MS, self.leave_now)
        return False

    def leave_now(self):
        self.leave_timer = None
        self.close()
        return False

    # --- déplacement : le voisin le plus proche dans la direction demandée

    def targets(self):
        found = []

        def walk(widget):
            if not widget.get_mapped() or not widget.get_sensitive():
                return
            if widget.get_can_focus() and isinstance(widget, (Gtk.Button, Gtk.Scale, VolumeControl)):
                found.append(widget)
            elif isinstance(widget, Gtk.Container):
                for child in widget.get_children():
                    walk(child)

        walk(self.stack.get_visible_child())
        return found

    def box_of(self, widget):
        x, y = widget.translate_coordinates(self.stack, 0, 0)
        allocation = widget.get_allocation()
        return x, y, x + allocation.width, y + allocation.height

    def move(self, dx, dy):
        focus = self.window.get_focus()
        targets = self.targets()
        if focus not in targets:
            if targets:
                targets[0].grab_focus()
            return
        left, top, right, bottom = self.box_of(focus)
        best = None
        for widget in targets:
            if widget is focus:
                continue
            l, t, r, b = self.box_of(widget)
            if dy:
                ahead = t - bottom if dy > 0 else top - b
                aside = max(0, l - right, left - r) * 3 + abs((l + r) - (left + right)) / 20
            else:
                ahead = l - right if dx > 0 else left - r
                if min(b, bottom) - max(t, top) <= 0:
                    continue
                aside = 0
            if ahead < -4:
                continue
            score = ahead + aside
            if best is None or score < best[0]:
                best = (score, widget)
        if best:
            best[1].grab_focus()

    def on_key_press(self, _widget, event):
        self.last_input = time.monotonic()
        self.by_mouse = False
        key, focus = event.keyval, self.window.get_focus()
        if key == Gdk.KEY_Escape:
            self.back()
            return True
        direction = {Gdk.KEY_Left: (-1, 0), Gdk.KEY_Right: (1, 0), Gdk.KEY_Up: (0, -1), Gdk.KEY_Down: (0, 1)}.get(key)
        if direction:
            if direction[0] and focus is self.volume:
                self.volume.step(direction[0])
            elif direction[0] and focus is self.scale:
                self.seek_to(self.position + 10 * direction[0])
            else:
                self.move(*direction)
            return True
        if key in (Gdk.KEY_Return, Gdk.KEY_KP_Enter):
            if focus is self.volume:
                self.toggle_mute()
            elif focus is self.scale:
                self.media('toggle')
            elif isinstance(focus, Gtk.Button):
                focus.clicked()
            return True
        return False

    def light(self, widget):
        """Marque l'élément choisi nous-mêmes : le style « focus » de GTK attend que la fenêtre soit active."""
        if self.lit is not None:
            self.lit.get_style_context().remove_class('lit')
        self.lit = widget
        if widget is not None:
            widget.get_style_context().add_class('lit')
        self.update_hints(widget)

    def update_hints(self, widget):
        """Les boutons utiles ici et maintenant, avec leur vrai dessin ; sans manette, un bouton pour sortir."""
        if not self.pad:
            page = self.stack.get_visible_child_name() if self.stack.get_visible_child() else 'main'
            leave = ('Fermer', self.close) if page == 'main' else ('Revenir', self.back)
            if self.hint_signature == leave[0]:
                return
            self.hint_signature = leave[0]
            clear(self.hints)
            button = styled(Gtk.Button(), 'leave')
            button.set_can_focus(False)
            content = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=12)
            content.pack_start(icon('window-close-symbolic' if page == 'main' else 'go-previous-symbolic', 22), False, False, 0)
            content.pack_start(label(leave[0]), False, False, 0)
            button.add(content)
            button.connect('clicked', lambda _b, action=leave[1]: action())
            self.hints.pack_start(button, False, False, 0)
            self.hints.show_all()
            return
        if widget is self.volume:
            hints = [('dpad', 'Régler'), ('cross', 'Couper le son')]
        elif widget is self.scale:
            hints = [('dpad', 'Avancer, reculer'), ('cross', 'Lecture ou pause')]
        else:
            hints = [('cross', getattr(widget, 'hint', 'Choisir'))]
        main = self.stack.get_visible_child_name() == 'main'
        leave = 'Fermer' if main and not self.outputs_open else 'Revenir'
        if hints[0][1] != leave:
            hints.append(('circle', leave))
        if main and len(hints) < 3:
            hints.append(('triangle', 'Couper le son'))
        if hints == self.hint_signature:
            return
        self.hint_signature = hints
        clear(self.hints)
        for name, text in hints:
            pair = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=10)
            pair.pack_start(glyph(name, 30), False, False, 0)
            pair.pack_start(label(text), False, False, 0)
            self.hints.pack_start(pair, False, False, 0)
        self.hints.show_all()

    # --- données

    def tick(self):
        if not self.is_open:
            return False
        if time.monotonic() - self.last_input > PANEL_IDLE_SECONDS:
            self.close()
            return False
        media = self.state.get('media') or {}
        # Entre deux mises à jour de RaspyTV, la position avance d'elle-même : la barre reste fluide.
        if media.get('playing') and time.monotonic() > self.seek_hold_until:
            self.position = min(self.position + 0.25, media.get('duration') or self.position + 0.25)
            self.show_position(self.position, media.get('duration') or 0)
        if int(time.monotonic() * 4) % 8 == 0:
            self.update_clock()
            self.update_controller()
        return True

    def update_clock(self):
        text = time.strftime('%H:%M')
        if self.clock.get_text() != text:
            self.clock.set_text(text)

    def apply_state(self, state):
        self.state = state
        media = state.get('media')
        self.title.set_text((media.get('title') or 'Sans titre') if media else 'Rien ne joue')
        self.artist.set_text(' – '.join(filter(None, (media.get('artist'), media.get('app')))) if media else 'La musique en fond s’affichera ici.')
        self.set_art((media or {}).get('artwork') or '')
        playing = bool(media and media.get('playing'))
        self.play_button.image.set_from_icon_name('media-playback-pause-symbolic' if playing else 'media-playback-start-symbolic', Gtk.IconSize.LARGE_TOOLBAR)
        self.play_button.image.set_pixel_size(26)
        # Sans lecture, la place reste réservée : l'opacité change, pas la mise en page.
        for box in (self.progress, self.controls):
            box.set_opacity(1.0 if media else 0.0)
            if not media and self.window.get_focus() is not None and self.window.get_focus().is_ancestor(box):
                self.volume.grab_focus()
            box.set_sensitive(bool(media))
        if media and time.monotonic() > self.seek_hold_until:
            self.position = float(media.get('position') or 0)
            self.show_position(self.position, float(media.get('duration') or 0))
        audio = state.get('audio') or {}
        if time.monotonic() > self.volume_hold_until and isinstance(audio.get('volume'), (int, float)):
            self.volume.set_value(audio['volume'], bool(audio.get('muted')))
        self.build_outputs(audio.get('outputs') or [], audio.get('bluetooth') or [])
        if time.monotonic() > self.bt_hold_until:
            self.set_bluetooth_add(state.get('bluetoothAdd') or {})

    def show_position(self, position, duration):
        self.scale.set_range(0, max(1.0, duration))
        self.scale.set_value(min(position, max(1.0, duration)))
        self.elapsed.set_text(format_time(position))
        self.duration.set_text(format_time(duration) if duration else '')

    def set_art(self, path):
        if path == self.art_path:
            return
        self.art_path = path
        try:
            pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, ART_SIZE, ART_SIZE, True) if path else None
        except GLib.Error:
            pixbuf = None
        if pixbuf:
            self.art.set_from_pixbuf(pixbuf)
        else:
            self.art.set_from_icon_name('audio-x-generic-symbolic', Gtk.IconSize.DIALOG)
            self.art.set_pixel_size(64)

    def toggle_outputs(self):
        self.outputs_open = not self.outputs_open
        self.outputs.set_visible(self.outputs_open)
        if self.outputs_open:
            self.outputs.show_all()
            rows = self.outputs.get_children()
            current = [row for row in rows if row.get_style_context().has_class('current')]
            if rows:
                GLib.idle_add(lambda: (current or rows)[0].grab_focus() and False)
        else:
            self.output_button.grab_focus()
        self.output_button.state_label.set_text('' if self.outputs_open else 'Changer')
        self.update_hints(self.window.get_focus())

    def build_outputs(self, outputs, bluetooth):
        signature = json.dumps([outputs, bluetooth], sort_keys=True)
        if signature == self.outputs_signature:
            return
        self.outputs_signature = signature
        focus = self.window.get_focus()
        kept = getattr(focus, 'target', None) if focus is not None and focus.is_ancestor(self.outputs) else None
        clear(self.outputs)

        def pick(output_id, active):
            if active:
                return self.toggle_outputs()
            row = self.window.get_focus()
            if hasattr(row, 'state_label'):
                row.state_label.set_text('Connexion…' if output_id.startswith('bt:') else 'Activation…')
            send({'action': 'audio-output', 'id': output_id})

        entries = [(output.get('id'), output.get('name') or 'Sortie audio', bool(output.get('active')),
                    'audio-headphones-symbolic' if output.get('headset')
                    else 'video-display-symbolic' if output.get('kind') == 'hdmi' else 'audio-speakers-symbolic', '') for output in outputs]
        entries += [(device.get('id'), device.get('name') or 'Appareil Bluetooth', False, 'bluetooth-active-symbolic', 'Se connecter') for device in bluetooth]
        for output_id, name, active, icon_name, state in entries:
            button = self.row(icon(icon_name, 22), name, lambda output_id=output_id, active=active: pick(output_id, active), 'Utiliser cette sortie', 'Active' if active else state, active)
            button.target = output_id
            self.outputs.pack_start(button, False, False, 0)
            if active:
                self.output_button.name_label.set_text(name)
                image = self.output_button.get_child().get_children()[0]
                image.set_from_icon_name(icon_name, Gtk.IconSize.LARGE_TOOLBAR)
                image.set_pixel_size(26)
        if not entries:
            self.output_button.name_label.set_text('Aucune sortie audio')
        add = self.row(icon('list-add-symbolic', 22), 'Ajouter un appareil Bluetooth', lambda: self.show_page('bluetooth'), 'Chercher un appareil')
        add.target = 'bt-add'
        self.outputs.pack_start(add, False, False, 0)
        if self.outputs_open:
            self.outputs.show_all()
            if kept is not None:
                rows = self.outputs.get_children()
                for button in rows:
                    if button.target == kept or button is rows[-1]:
                        button.grab_focus()
                        break

    # --- actions

    def media(self, op):
        self.last_input = time.monotonic()
        send({'action': 'media', 'op': op})

    def on_seek(self, _scale, _scroll, value):
        self.seek_to(value)
        return False

    def seek_to(self, value):
        duration = float((self.state.get('media') or {}).get('duration') or 0)
        self.last_input = time.monotonic()
        self.position = max(0.0, min(value, duration or value))
        self.seek_hold_until = time.monotonic() + 1.6
        self.show_position(self.position, duration)
        if self.seek_timer:
            GLib.source_remove(self.seek_timer)
        self.seek_timer = GLib.timeout_add(350, self.send_seek)

    def send_seek(self):
        self.seek_timer = None
        send({'action': 'media', 'op': 'seek', 'value': round(self.position, 1)})
        return False

    def on_volume(self, value):
        self.last_input = time.monotonic()
        self.volume_hold_until = time.monotonic() + 1.2
        if self.volume_timer:
            GLib.source_remove(self.volume_timer)
        self.volume_timer = GLib.timeout_add(120, self.send_volume, value)

    def send_volume(self, value):
        self.volume_timer = None
        send({'action': 'volume-set', 'value': value})
        return False

    def toggle_mute(self):
        self.last_input = time.monotonic()
        send({'action': 'volume-mute'})

    def ambilight_request(self, payload=None):
        """Interroge ou bascule l'Ambilight hors du fil GTK : un service muet ne fige jamais le panneau."""
        self.ambilight_state.set_text('…')

        def work():
            import urllib.request
            try:
                data = json.dumps(payload).encode() if payload is not None else None
                request = urllib.request.Request(AMBILIGHT_URL, data=data, method='POST' if data else 'GET',
                                                 headers={'Content-Type': 'application/json'})
                with urllib.request.urlopen(request, timeout=0.8) as response:
                    state = json.loads(response.read().decode() or '{}')
                message = str(state.get('msg') or '')
                text = ('Erreur' if message.startswith('erreur') else 'Démarrage…' if message == 'démarrage'
                        else 'Allumé' if state.get('on') else 'Éteint')
            except Exception:
                text = 'Indisponible'
            GLib.idle_add(self.ambilight_state.set_text, text)

        threading.Thread(target=work, daemon=True).start()

    def update_controller(self):
        capacity, status, address = controller_battery()
        self.controller_address = address
        context = self.battery.get_style_context()
        low = capacity is not None and capacity <= 15 and status != 'Charging'
        context.add_class('amber') if low else context.remove_class('amber')
        if capacity is None:
            text = 'Manette éteinte'
        else:
            text = f'{capacity} %' + (', en charge' if status == 'Charging' else ', à recharger' if low else '')
        if self.battery.get_text() != text:
            self.battery.set_text(text)

    def detect_connection(self):
        """bluetoothctl est lent : interrogé une fois à l'ouverture, hors de l'interface."""
        _capacity, _status, address = controller_battery()
        connected = False
        if address:
            try:
                info = subprocess.run(['bluetoothctl', 'info', address], capture_output=True, text=True, timeout=3).stdout
                connected = 'Connected: yes' in info
            except (OSError, subprocess.SubprocessError):
                pass
        GLib.idle_add(self.set_bluetooth, connected)

    def set_bluetooth(self, connected):
        self.controller_bluetooth = connected
        return False

    def power_off_controller(self):
        address = self.controller_address
        self.close()
        if address:
            threading.Thread(target=lambda: subprocess.run(['bluetoothctl', 'disconnect', address], capture_output=True, timeout=10), daemon=True).start()

    def system_power(self, op):
        self.close()
        send({'action': 'system-power', 'op': op})


# ---------------------------------------------------------------- état et commandes

state_mtimes = {}


pad_state = None


def refresh_pad():
    """Manette allumée ou éteinte : le panneau et l'accueil changent de boutons aussitôt."""
    global pad_state
    present = controller_present()
    if present != pad_state:
        pad_state = present
        panel.set_pad(present)
        send({'action': 'input-mode', 'pad': present})
    return True


def refresh_state():
    for path, handler in ((STATE_PATH, navigation_changed), (PANEL_STATE_PATH, panel_state_changed)):
        if not path:
            continue
        try:
            modified = os.path.getmtime(path)
        except OSError:
            continue
        if state_mtimes.get(path) == modified:
            continue
        state_mtimes[path] = modified
        data = read_json(path)
        if isinstance(data, dict):
            handler(data)
    return True


last_audio = None


def navigation_changed(data):
    global last_audio
    panel.set_navigation(data)
    handle.update(data)
    audio = (data.get('systemVolume'), bool(data.get('systemMuted')))
    if isinstance(audio[0], (int, float)):
        if last_audio is not None and audio != last_audio:
            osd.show(*audio)
        last_audio = audio


def panel_state_changed(data):
    if panel.is_open:
        panel.apply_state(data)


def start_control_socket():
    """Canal de commande de RaspyTV vers ce processus (ouverture du panneau, notamment)."""
    if not LAYER_SOCKET:
        return None
    try:
        os.unlink(LAYER_SOCKET)
    except OSError:
        pass
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(LAYER_SOCKET)
    os.chmod(LAYER_SOCKET, 0o600)
    server.listen(4)
    server.setblocking(False)

    def accept(_fd, _condition):
        try:
            client, _ = server.accept()
        except OSError:
            return True
        with client:
            client.settimeout(0.3)
            data = b''
            try:
                while len(data) < 4096:
                    chunk = client.recv(1024)
                    if not chunk:
                        break
                    data += chunk
                command = json.loads(data.decode('utf-8'))
            except (OSError, ValueError):
                return True
        if isinstance(command, dict):
            operation = {'panel': panel.toggle, 'back': panel.back, 'close': panel.close, 'pointer': handle.peek}.get(command.get('op'))
            if operation:
                operation()
        return True

    GLib.io_add_watch(server.fileno(), GLib.PRIORITY_DEFAULT, GLib.IO_IN, accept)
    return server


def cleanup():
    for path in (PANEL_FLAG, LAYER_SOCKET):
        if path:
            try:
                os.unlink(path)
            except OSError:
                pass


provider = Gtk.CssProvider()
provider.load_from_data(CSS.encode('utf-8'))
Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

osd = VolumeOsd()
panel = Panel()
handle = Handle()
control_server = start_control_socket()
try:
    os.unlink(PANEL_FLAG)  # Un panneau ne peut pas être resté ouvert d'un lancement précédent.
except OSError:
    pass

# Contrairement à signal.signal, unix_signal_add réveille GTK aussitôt : la manette doit réagir sans délai.
GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, lambda *_args: Gtk.main_quit() or False)
GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGHUP, lambda *_args: panel.toggle() or True)
GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGUSR1, lambda *_args: panel.open() or True)
GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGUSR2, lambda *_args: panel.close() or True)
GLib.timeout_add(350, refresh_state)
GLib.timeout_add(1000, refresh_pad)
refresh_state()
refresh_pad()
osd.box.set_opacity(0.0)
try:
    Gtk.main()
finally:
    cleanup()
