# Cell 1: Install headless Blender 5.x (or 4.5 LTS fallback) + verify Tesla T4 Cycles GPU (OptiX/CUDA)
import os, subprocess, sys, time, urllib.request

t0 = time.time()
BLENDER_DIR = "/content/blender"
BLENDER_BIN = os.path.join(BLENDER_DIR, "blender")

# 1. Minimal shared libs Blender headless links against on Ubuntu 22.04
subprocess.run(
    "apt-get -qq update && apt-get -qq install -y libxi6 libxxf86vm1 libxfixes3 libxrender1 libxkbcommon0 libsm6 libgl1 libgomp1 >/dev/null",
    shell=True, check=False,
)

# 2. Download & extract Blender (prefer 5.1.0 -> 5.0.1 -> 4.5.3 LTS; all support slotted Actions API!)
CANDIDATES = [
    ("5.1.0", "https://download.blender.org/release/Blender5.1/blender-5.1.0-linux-x64.tar.xz"),
    ("5.0.1", "https://download.blender.org/release/Blender5.0/blender-5.0.1-linux-x64.tar.xz"),
    ("5.0.0", "https://download.blender.org/release/Blender5.0/blender-5.0.0-linux-x64.tar.xz"),
    ("4.5.3", "https://download.blender.org/release/Blender4.5/blender-4.5.3-linux-x64.tar.xz"),
    ("4.5.0", "https://download.blender.org/release/Blender4.5/blender-4.5.0-linux-x64.tar.xz"),
]

if not os.path.exists(BLENDER_BIN):
    chosen_ver, chosen_url = None, None
    for ver, url in CANDIDATES:
        try:
            req = urllib.request.Request(url, method="HEAD")
            with urllib.request.urlopen(req, timeout=15) as resp:
                if resp.status == 200:
                    chosen_ver, chosen_url = ver, url
                    break
        except Exception:
            continue
    if not chosen_url:
        raise RuntimeError("Could not reach any official Blender Linux x64 release URL")
    tar_path = f"/content/blender-{chosen_ver}.tar.xz"
    print(f"[Setup] Downloading Blender {chosen_ver} from {chosen_url} ...")
    subprocess.run(["curl", "-fL", "--progress-bar", "-o", tar_path, chosen_url], check=True)
    os.makedirs(BLENDER_DIR, exist_ok=True)
    print(f"[Setup] Extracting to {BLENDER_DIR} ...")
    subprocess.run(["tar", "-xf", tar_path, "-C", BLENDER_DIR, "--strip-components=1"], check=True)
    os.remove(tar_path)

# 3. Verify Blender + numpy + slotted Actions API + Cycles GPU (OptiX -> CUDA -> CPU)
ver_out = subprocess.check_output([BLENDER_BIN, "--version"], text=True).splitlines()[0]
print(f"[Setup] Installed: {ver_out}")

# Ensure Pillow in Colab Python AND in Blender's bundled Python (for labeled contact sheets)
subprocess.run([sys.executable, "-m", "pip", "install", "-q", "pillow"], check=False)

PROBE_SCRIPT = r'''
import bpy, numpy as np, time, os

print("[Probe] Blender:", bpy.app.version_string, "NumPy:", np.__version__)

# Verify Blender 4.4+/5.x slotted Action API used by tools/blender/export_motions.py
act = bpy.data.actions.new("ProbeAct")
slot = act.slots.new(id_type="OBJECT", name="ProbeObj")
layer = act.layers.new(name="Layer")
strip = layer.strips.new(type="KEYFRAME")
cb = strip.channelbag(slot, ensure=True)
assert cb is not None, "Slotted action channelbag failed"
print("[Probe] Slotted Actions API: OK")

prefs = bpy.context.preferences.addons["cycles"].preferences
chosen = "CPU"
for backend in ("OPTIX", "CUDA"):
    try:
        prefs.compute_device_type = backend
        prefs.get_devices()
        gpus = [d for d in prefs.devices if d.type == backend]
        if not gpus:
            continue
        for d in prefs.devices:
            d.use = (d.type == backend)
        sc = bpy.context.scene
        sc.render.engine = "CYCLES"
        sc.cycles.device = "GPU"
        sc.cycles.samples = 8
        sc.cycles.use_denoising = False
        sc.render.resolution_x = 128
        sc.render.resolution_y = 128
        sc.render.filepath = "/tmp/probe_gpu.png"
        t1 = time.time()
        bpy.ops.render.render(write_still=True)
        dt = time.time() - t1
        print(f"[Probe] Cycles {backend} GPU render OK in {dt:.2f}s ({[d.name for d in gpus]})")
        chosen = backend
        break
    except Exception as e:
        print(f"[Probe] {backend} failed: {e}")

with open("/content/blender_backend.txt", "w") as f:
    f.write(chosen)
print(f"[Probe] Selected Cycles backend: {chosen}")
'''

with open("/content/probe_blender.py", "w") as f:
    f.write(PROBE_SCRIPT)

res = subprocess.run([BLENDER_BIN, "-b", "--python", "/content/probe_blender.py"], text=True, capture_output=True)
print(res.stdout[-2500:])
if res.returncode != 0:
    print("STDERR:", res.stderr[-1500:])
    raise RuntimeError(f"Blender probe exited {res.returncode}")

# Install Pillow into Blender's bundled Python too if missing
bpy_py = subprocess.check_output(
    [BLENDER_BIN, "-b", "--python-expr", "import sys; print('PYBIN:' + sys.executable)"],
    text=True,
)
for ln in bpy_py.splitlines():
    if ln.startswith("PYBIN:"):
        py_exe = ln.split("PYBIN:", 1)[1].strip()
        subprocess.run([py_exe, "-m", "pip", "install", "-q", "pillow"], check=False)
        break

print(f"[Setup] Done in {time.time() - t0:.1f}s. Backend:", open("/content/blender_backend.txt").read().strip())
