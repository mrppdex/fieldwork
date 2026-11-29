"""
mcp-for-blender (localhost:9876) TCP JSON socket client for Fieldwork Training Studio.

Protocol (mcp_for_blender 2.3.1 / blender_mcp 2.0.0):
  - Raw UTF-8 JSON over TCP localhost:9876 (no length prefix / newline framing).
  - Request:  {"type": "<cmd>", "params": {...}}
  - Response: {"status": "success", "result": ...} | {"status": "error", "message": "..."}

CLI Usage:
  python3 tools/blender/mcp_sync.py --ping
  python3 tools/blender/mcp_sync.py --scene-info
  python3 tools/blender/mcp_sync.py --sync bm-max-hang
  python3 tools/blender/mcp_sync.py --screenshot tools/blender/renders/live_preview.png
  python3 tools/blender/mcp_sync.py --export-glb bm-max-hang tools/blender/exports/bm-max-hang.glb
"""

import argparse
import json
import os
import socket
import sys

DEFAULT_HOST = 'localhost'
DEFAULT_PORT = 9876
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))


class BlenderMCPClient:
    def __init__(self, host=DEFAULT_HOST, port=DEFAULT_PORT, timeout=15.0):
        self.host = host
        self.port = port
        self.timeout = timeout

    def send_command(self, cmd_type, params=None):
        payload = json.dumps({'type': cmd_type, 'params': params or {}}).encode('utf-8')
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(self.timeout)
        try:
            sock.connect((self.host, self.port))
            sock.sendall(payload)
            chunks = []
            while True:
                data = sock.recv(8192)
                if not data:
                    break
                chunks.append(data)
                raw = b''.join(chunks).decode('utf-8')
                try:
                    return json.loads(raw)
                except json.JSONDecodeError:
                    continue
            if not chunks:
                raise RuntimeError('Empty response from mcp-for-blender socket')
            return json.loads(b''.join(chunks).decode('utf-8'))
        finally:
            sock.close()

    def ping(self):
        return self.send_command('ping')

    def get_scene_info(self):
        return self.send_command('get_scene_info')

    def execute_code(self, code):
        return self.send_command('execute_code', {'code': code})

    def get_viewport_screenshot(self, filepath, max_size=800):
        return self.send_command('get_viewport_screenshot', {
            'filepath': os.path.abspath(filepath),
            'max_size': max_size,
            'format': 'png',
        })

    def export_scene(self, filepath, fmt='glb', object_names=None, selection_only=False):
        params = {
            'filepath': os.path.abspath(filepath),
            'format': fmt,
            'selection_only': selection_only,
            'apply_modifiers': True,
        }
        if object_names:
            params['object_names'] = list(object_names)
        return self.send_command('export_scene', params)


def build_sync_script(exercise_id):
    script_dir_repr = repr(SCRIPT_DIR)
    ex_repr = repr(exercise_id)
    return f"""
import sys, bpy
if {script_dir_repr} not in sys.path:
    sys.path.insert(0, {script_dir_repr})
import rig_builder, motion_recipes

recipes = motion_recipes.build_all_recipes()
if {ex_repr} not in recipes:
    raise ValueError('Unknown exercise ID: ' + {ex_repr})
rec = recipes[{ex_repr}]
rig_builder.reset_scene()
arm = rig_builder.build_fieldwork_rig(with_meshes=True)
hands = rig_builder.build_hands_rig(with_meshes=True)
props = rig_builder.build_props()
pinch = props['pinch_root']
is_f = rec['fingers']
active = hands if is_f else arm
(arm if is_f else hands).hide_set(True)
frames_total = max(120, int(round(rec['seconds'] * 30)))
n_keys = len(rec['frames'])
key_times = rec['times'] if rec['times'] else [i / (n_keys - 1) for i in range(n_keys)]
if is_f:
    act, slot = rig_builder.build_hands_action(hands, 'Live_' + rec['id'], frames_total, key_times, rec['frames'])
else:
    act, slot = rig_builder.build_body_action(arm, 'Live_' + rec['id'], frames_total, key_times, rec['frames'])
if active.animation_data is None:
    active.animation_data_create()
active.animation_data.action = act
active.animation_data.action_slot = slot
bpy.context.scene.frame_start = 1
bpy.context.scene.frame_end = frames_total
still_t = key_times[min(rec['still'], len(key_times) - 1)]
bpy.context.scene.frame_set(int(round(1 + still_t * (frames_total - 1))))
rig_builder.set_props_visibility(props, rec['id'], rec['surface'])
print('Synced', rec['id'], 'frames=', frames_total)
"""


def main():
    parser = argparse.ArgumentParser(description='Fieldwork Blender MCP Socket Sync Client')
    parser.add_argument('--host', default=DEFAULT_HOST)
    parser.add_argument('--port', type=int, default=DEFAULT_PORT)
    parser.add_argument('--ping', action='store_true')
    parser.add_argument('--scene-info', action='store_true')
    parser.add_argument('--sync', metavar='EXERCISE_ID')
    parser.add_argument('--screenshot', metavar='PNG_PATH')
    parser.add_argument('--export-glb', nargs=2, metavar=('EXERCISE_ID', 'GLB_PATH'))
    args = parser.parse_args()

    client = BlenderMCPClient(host=args.host, port=args.port)
    try:
        if args.ping:
            print(json.dumps(client.ping(), indent=2))
        elif args.scene_info:
            print(json.dumps(client.get_scene_info(), indent=2))
        elif args.sync:
            res = client.execute_code(build_sync_script(args.sync))
            print(json.dumps(res, indent=2))
        elif args.screenshot:
            res = client.get_viewport_screenshot(args.screenshot)
            print(json.dumps(res, indent=2))
        elif args.export_glb:
            ex_id, glb_path = args.export_glb
            client.execute_code(build_sync_script(ex_id))
            res = client.export_scene(glb_path, fmt='glb')
            print(json.dumps(res, indent=2))
        else:
            parser.print_help()
    except (OSError, TimeoutError, RuntimeError) as exc:
        print(f'[mcp_sync] Blender MCP unreachable at {args.host}:{args.port}: {exc}', file=sys.stderr)
        sys.exit(2)


if __name__ == '__main__':
    main()
